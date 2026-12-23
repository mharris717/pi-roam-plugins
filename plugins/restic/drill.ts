// A restore drill: restores part of a snapshot to a private temporary folder, checks that every file the snapshot
// lists came back whole, and deletes the folder. Restic's own `--verify` compares the restored bytes with the
// repository; the walk here compares what is on disk with the snapshot's listing, so neither is taken on trust alone.

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, open, readdir, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DrillRequest, DrillStage } from "./contract.ts";
import { DRILL_TIMEOUT_MS, ResticError, type RunOptions, runRestic, snapshotPath } from "./restic.ts";

/** What a drill found (see `Drill`). */
export interface DrillResult {
	readonly outcome: "passed" | "failed" | "skipped" | "cancelled";
	readonly snapshot: string;
	readonly expected: number;
	readonly verified: number;
	readonly bytes: number;
	readonly fingerprint: string;
	readonly problem: string;
}

type Expected = { readonly path: string; readonly size: number };

/** The most files one drill lists in memory. */
const MAX_FILES = 500_000;

/** Free space left on the disk beyond what the drill restores. */
const HEADROOM_BYTES = 256 * 1024 * 1024;

/** Ends a drill that can't tell anything about the backup. */
class Skipped extends Error {}

/** `path` as a Restic include pattern matching only itself. */
export function literalPattern(path: string): string {
	return path.replace(/[\\*?[\]]/g, "\\$&");
}

/** `path` as a line of an include file, where Restic also expands `$NAME`. */
export function patternLine(path: string): string {
	return literalPattern(path).replaceAll("$", "$$$$");
}

/** The files the drill is about, by the snapshot's own listing. */
async function choose(
	{ snapshot, scope, maxMiB }: DrillRequest,
	options: RunOptions,
): Promise<{ readonly id: string; readonly files: readonly Expected[] }> {
	const limit = maxMiB * 1024 * 1024;
	const files: Expected[] = [];
	let id = snapshot;
	let seen = 0;
	let bytes = 0;
	const args =
		scope.kind === "path"
			? ["ls", "--recursive", snapshot, snapshotPath(scope.path)]
			: ["ls", "--recursive", snapshot];
	await runRestic(args, options, (value) => {
		if (value.struct_type === "snapshot") id = String(value.id);
		if (value.struct_type !== "node" || value.type !== "file") return;
		const file = { path: String(value.path), size: Number(value.size ?? 0) };
		if (scope.kind === "path") {
			bytes += file.size;
			if (bytes > limit) throw new Skipped(`The files are larger than the ${maxMiB} MiB limit.`);
			if (files.length === MAX_FILES)
				throw new Skipped(`There are more than ${MAX_FILES} files; choose a smaller folder.`);
			files.push(file);
			return;
		}
		// An include file holds one trimmed pattern per line, so a name it can't hold isn't drawn.
		if (file.size > limit || /[\r\n]|\s$/.test(file.path)) return;
		// Reservoir sampling: every file is as likely as any other, without keeping the whole listing.
		seen++;
		if (files.length < scope.files) files.push(file);
		else {
			const at = Math.floor(Math.random() * seen);
			if (at < scope.files) files[at] = file;
		}
	});
	if (scope.kind === "path") {
		if (files.length === 0) throw new Skipped("There are no files at that path in the snapshot.");
		return { id, files };
	}
	const fitting: Expected[] = [];
	for (const file of files) {
		if (bytes + file.size > limit) continue;
		bytes += file.size;
		fitting.push(file);
	}
	if (fitting.length === 0) throw new Skipped(`The snapshot has no files within the ${maxMiB} MiB limit.`);
	return { id, files: fitting };
}

/** The SHA-256 of the regular file at `path`, or why it isn't what the snapshot lists. */
async function check(path: string, size: number): Promise<{ readonly hash: string } | { readonly wrong: string }> {
	const stat = await lstat(path).catch(() => undefined);
	if (stat === undefined) return { wrong: "missing" };
	if (!stat.isFile()) return { wrong: "not a regular file" };
	if (stat.size !== size) return { wrong: `${stat.size} bytes instead of ${size}` };
	// A file backed up unreadable comes back unreadable.
	if ((stat.mode & 0o400) === 0) await chmod(path, 0o600);
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		const hash = createHash("sha256");
		for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
		return { hash: hash.digest("hex") };
	} finally {
		await file.close();
	}
}

/** Makes every folder under `dir` ours to enter: restored folders have the modes they were backed up with. */
async function unlock(dir: string): Promise<void> {
	await chmod(dir, 0o700);
	for (const entry of await readdir(dir, { withFileTypes: true }))
		if (entry.isDirectory()) await unlock(join(dir, entry.name));
}

async function removeTree(dir: string): Promise<void> {
	await unlock(dir).catch(() => {});
	await rm(dir, { recursive: true, force: true });
}

/** Deletes what drills cut short by a crash left behind. */
export async function clearDrills(root: string): Promise<void> {
	await removeTree(root);
}

/** Runs `request`; never throws: whatever went wrong is the result. `minor`: Restic's minor version. */
export async function runDrill(
	request: DrillRequest,
	root: string,
	minor: number,
	options: RunOptions,
	onStage: (stage: DrillStage) => void,
): Promise<DrillResult> {
	const running = { ...options, timeoutMs: DRILL_TIMEOUT_MS };
	const result = { snapshot: request.snapshot, expected: 0, verified: 0, bytes: 0, fingerprint: "", problem: "" };
	let dir: string | undefined;
	try {
		onStage("listing");
		const { id, files } = await choose(request, running);
		const bytes = files.reduce((sum, { size }) => sum + size, 0);
		Object.assign(result, { snapshot: id, expected: files.length });

		await mkdir(root, { recursive: true, mode: 0o700 });
		const { bavail, bsize } = await statfs(root);
		if (bavail * bsize < bytes + HEADROOM_BYTES)
			throw new Skipped("There isn't enough free disk space on the server.");
		dir = await mkdtemp(join(root, "drill-"));
		const target = join(dir, "files");

		onStage("restoring");
		const args = ["restore", id, "--target", target, "--verify"];
		// Extended attributes often need root to set; a drill is about the files' content.
		if (minor >= 18) args.push("--exclude-xattr", "*");
		if (request.scope.kind === "sample") {
			const include = join(dir, "include");
			await writeFile(include, `${files.map(({ path }) => patternLine(path)).join("\n")}\n`, { mode: 0o600 });
			args.push("--include-file", include);
		} else {
			const path = snapshotPath(request.scope.path);
			if (path !== "/") args.push("--include", literalPattern(path));
		}
		// A restore that failed still tells how much came back: the check below runs either way.
		let restoreProblem = "";
		let damaged: ReadonlySet<string> = new Set();
		await runRestic(args, running, () => {}).catch((error: unknown) => {
			if (!(error instanceof ResticError) || error.code === 130) throw error;
			restoreProblem = error.message;
			damaged = error.items;
		});

		onStage("checking");
		await unlock(target).catch(() => {});
		const manifest = createHash("sha256");
		const wrong: string[] = [];
		for (const { path, size } of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
			if (options.signal?.aborted) return { ...result, outcome: "cancelled" };
			if (damaged.has(path)) continue;
			const checked = await check(join(target, path), size);
			if ("wrong" in checked) {
				if (wrong.length < 5) wrong.push(`${path}: ${checked.wrong}`);
				continue;
			}
			manifest.update(`${checked.hash}  ${path}\0`);
			result.verified++;
			result.bytes += size;
		}
		// Restic failed without saying on which of these files: none of them can be vouched for.
		if (restoreProblem !== "" && result.verified === files.length) Object.assign(result, { verified: 0, bytes: 0 });
		const passed = restoreProblem === "" && result.verified === files.length;
		return {
			...result,
			outcome: passed ? "passed" : "failed",
			// Of a whole restore only: a partial one's would look like evidence.
			fingerprint: passed ? manifest.digest("hex") : "",
			problem: [restoreProblem, ...wrong].filter(Boolean).join("; ").slice(0, 1_500),
		};
	} catch (error) {
		if (options.signal?.aborted) return { ...result, outcome: "cancelled" };
		const problem = error instanceof Error ? error.message : String(error);
		return { ...result, outcome: error instanceof Skipped ? "skipped" : "failed", problem };
	} finally {
		if (dir !== undefined) await removeTree(dir).catch(() => {});
	}
}
