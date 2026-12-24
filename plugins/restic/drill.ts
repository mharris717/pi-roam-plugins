// A restore drill: restores part of a snapshot to a private folder on the machine, checks that every file the snapshot
// lists came back whole, and deletes the folder. Restic's own `--verify` compares the restored bytes with the
// repository; the check here compares what is on disk with the snapshot's listing, so neither is taken on trust alone.

import { createHash } from "node:crypto";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import type { DrillRequest } from "./contract.ts";
import { lineSplitter, literalPattern, ResticError, type RunOptions, runRestic, snapshotPath } from "./restic.ts";
import { type OnProgress, progressOf, type RunResult, restoring, Skipped } from "./runs.ts";

type Expected = { readonly path: string; readonly size: number };

/** The most files one drill lists in memory. */
const MAX_FILES = 500_000;

/** Free space left on the disk beyond what the drill restores. */
const HEADROOM_BYTES = 256 * 1024 * 1024;

/** `path` as a line of an include file, where Restic also expands `$NAME`. */
export function patternLine(path: string): string {
	return literalPattern(path).replaceAll("$", "$$$$");
}

/** Runs a POSIX shell script on the machine with `args` as `$1` and on, handing on each line it prints. */
async function sh(
	env: ExecutionEnv,
	script: string,
	args: readonly string[],
	context: Context,
	onLine: (line: string) => void = () => {},
): Promise<void> {
	let problem = "";
	const out = lineSplitter(onLine);
	const result = await env.exec(
		["/bin/sh", "-c", script, "sh", ...args],
		{
			cwd: "/",
			onOutput: (chunk, _context, { stream }) => {
				if (stream === "stdout") out.push(chunk);
				else if (problem.length < 500) problem += chunk;
			},
		},
		context,
	);
	if (!result.ok) throw result.error;
	out.end();
	if (result.value.exitCode !== 0) throw new Error(problem.trim() || `exit code ${result.value.exitCode}`);
}

/** Deletes a drill's folder. Restored folders have the modes they were backed up with, so they are opened up first. */
export async function clearDrill(env: ExecutionEnv, dir: string, context: Context): Promise<void> {
	await sh(env, '[ ! -e "$1" ] || { chmod -R u+rwX "$1" 2>/dev/null; rm -rf "$1"; }', [dir], context);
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
	await runRestic(
		args,
		options,
		(value) => {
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
		},
		{ unlimited: true },
	);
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

/** What is at `root` and below, by path relative to it: a file's size, or `null` for what is neither file nor folder. */
async function sizesBelow(env: ExecutionEnv, root: string, context: Context): Promise<Map<string, number | null>> {
	const found = new Map<string, number | null>();
	const folders = [""];
	for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
		const opened = await env.openDirReader(`${root}${folder}`, context);
		if (!opened.ok) {
			if (opened.error.code === "not_found") continue;
			throw opened.error;
		}
		try {
			for (let done = false; !done; ) {
				const page = await opened.value.next(1_000, context);
				if (!page.ok) throw page.error;
				done = page.value.done;
				for (const { name, kind, size } of page.value.entries) {
					const path = `${folder}/${name}`;
					if (kind === "directory") folders.push(path);
					else found.set(path, kind === "file" ? size : null);
				}
			}
		} finally {
			await opened.value.close(context);
		}
	}
	return found;
}

/** Linux has `sha256sum`, macOS `shasum`; both write a name with a line break or backslash escaped, after a `\`. */
const HASH = [
	'cd "$1" || exit 1',
	"if command -v sha256sum >/dev/null 2>&1; then find . -type f -exec sha256sum {} +",
	"else find . -type f -exec shasum -a 256 {} +; fi",
].join("; ");

const HASH_LINE = /^(\\?)([0-9a-f]{64}) [ *]\.(\/.*)$/;
const ESCAPED = { n: "\n", r: "\r", "\\": "\\" } as const;

/** A line of `HASH` as a path below the folder and its SHA-256. */
export function hashLine(line: string): readonly [path: string, hash: string] | undefined {
	const [, escaped, hash, name] = HASH_LINE.exec(line) ?? [];
	if (hash === undefined || name === undefined) return undefined;
	const path =
		escaped === "" ? name : name.replace(/\\([nr\\])/g, (_all, code: keyof typeof ESCAPED) => ESCAPED[code]);
	return [path, hash];
}

/** Runs `request` in `dir`, which it makes and deletes. `minor`: Restic's minor version. */
export async function runDrill(
	request: DrillRequest,
	dir: string,
	minor: number,
	options: RunOptions,
	cleanup: Context,
	onProgress: OnProgress,
): Promise<RunResult> {
	const { env, context } = options;
	onProgress({ phase: "listing" });
	const { id, files } = await choose(request, options);
	const bytes = files.reduce((sum, { size }) => sum + size, 0);
	const result = { snapshot: id, totalFiles: files.length };
	try {
		// One left by a server that stopped mid-drill is in the way.
		await clearDrill(env, dir, context);
		await sh(env, 'umask 077; mkdir -p "$1"', [dir], context);
		let free = Number.NaN;
		await sh(env, 'df -Pk "$1"', [dir], context, (line) => {
			// The mount's name may hold spaces: the numbers are found by the percentage after them.
			free = Number(/\s(\d+)\s+\d+%\s/.exec(line)?.[1] ?? free) * 1024;
		});
		if (free < bytes + HEADROOM_BYTES)
			return {
				...result,
				outcome: "skipped",
				problem: "There isn't enough free disk space on the machine for this drill.",
			};
		const target = `${dir}/files`;
		const args = ["restore", id, "--target", target, "--verify"];
		// Extended attributes often need root to set; a drill is about the files' content.
		if (minor >= 18) args.push("--exclude-xattr", "*");
		if (request.scope.kind === "sample") {
			const include = `${dir}/include`;
			const lines = `${files.map(({ path }) => patternLine(path)).join("\n")}\n`;
			const written = await env.writeFile(include, lines, context);
			if (!written.ok) throw written.error;
			args.push("--include-file", include);
		} else {
			const path = snapshotPath(request.scope.path);
			if (path !== "/") args.push("--include", literalPattern(path));
		}
		// A restore that failed still tells how much came back: the check below runs either way.
		let restoreProblem = "";
		let damaged: ReadonlySet<string> = new Set();
		await restoring(args, options, (value) => {
			if (value.message_type === "status") onProgress(progressOf(value));
		}).catch((error: unknown) => {
			if (!(error instanceof ResticError) || error.code === 130) throw error;
			restoreProblem = error.message;
			damaged = error.items;
		});

		onProgress({ phase: "verifying", percent: null, secondsLeft: null, current: "" });
		const hashes = new Map<string, string>();
		let sizes = new Map<string, number | null>();
		// A file backed up unreadable comes back unreadable.
		await sh(env, '[ ! -d "$1" ] || chmod -R u+rwX "$1"', [target], context);
		const there = await env.exists(target, context);
		if (there.ok && there.value) {
			sizes = await sizesBelow(env, target, context);
			await sh(env, HASH, [target], context, (line) => {
				const found = hashLine(line);
				if (found !== undefined) hashes.set(...found);
			});
		}
		const manifest = createHash("sha256");
		const wrong: string[] = [];
		let verified = 0;
		let verifiedBytes = 0;
		for (const { path, size } of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
			if (damaged.has(path)) continue;
			const found = sizes.get(path);
			const hash = hashes.get(path);
			const fault =
				found === undefined
					? "missing"
					: found === null
						? "not a regular file"
						: found !== size
							? `${found} bytes instead of ${size}`
							: hash === undefined
								? "unreadable"
								: undefined;
			if (fault !== undefined) {
				if (wrong.length < 5) wrong.push(`${path}: ${fault}`);
				continue;
			}
			manifest.update(`${hash}  ${path}\0`);
			verified++;
			verifiedBytes += size;
		}
		const passed = restoreProblem === "" && verified === files.length;
		// Restic failed without saying on which of these files: none of them can be vouched for.
		const vouched = passed || verified < files.length;
		return {
			...result,
			outcome: passed ? "succeeded" : "failed",
			files: vouched ? verified : 0,
			bytes: vouched ? verifiedBytes : 0,
			// Of a whole restore only: a partial one's would look like evidence.
			fingerprint: passed ? manifest.digest("hex") : "",
			problem: [restoreProblem, ...wrong].filter(Boolean).join("; ").slice(0, 1_500),
		};
	} finally {
		// Also after a cancel: under a context nobody ends.
		await clearDrill(env, dir, cleanup).catch(() => {});
	}
}
