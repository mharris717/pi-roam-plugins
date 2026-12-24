// The runs that change a repository or a machine: a backup, a check, a cleanup, a restore. Each answers what goes into
// the history, and throws a `ResticError` when Restic failed.

import { posix } from "node:path";
import { invalid } from "@earendil-works/pi-roam/v1";
import { hasKeepRule, type Plan, type Policy, type Progress, type RestoreRequest, type Run } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	count,
	type Ended,
	type Json,
	KEEPS_NOTHING,
	literalPattern,
	policyArgs,
	ResticError,
	type RunOptions,
	runRestic,
	snapshotPath,
	text,
} from "./restic.ts";

/** What a run adds to its record. */
export type RunResult = Pick<Run, "outcome"> &
	Partial<
		Pick<
			Run,
			"snapshot" | "files" | "totalFiles" | "changed" | "bytes" | "stored" | "removed" | "fingerprint" | "problem"
		>
	>;

export type OnProgress = (progress: Partial<Omit<Progress, "run" | "kind">>) => void;

/** Ends a run that had nothing it could do or learn. */
export class Skipped extends Error {}

/** A `status` line of a backup or a restore. */
export function progressOf(raw: Json): Parameters<OnProgress>[0] {
	const [current = ""] = Array.isArray(raw.current_files) ? raw.current_files : [];
	const files = count(raw.files_done ?? raw.files_restored);
	const totalBytes = count(raw.total_bytes);
	return {
		phase: "working",
		// Restic counts what there is to do while it works: until then its share is of nothing.
		percent: totalBytes > 0 ? Math.min(100, Math.round(count(raw.percent_done) * 1_000) / 10) : null,
		files,
		totalFiles: count(raw.total_files),
		bytes: count(raw.bytes_done ?? raw.bytes_restored),
		totalBytes,
		secondsLeft: raw.seconds_remaining === undefined ? null : count(raw.seconds_remaining),
		current: String(current),
	};
}

/** The plan's arguments; none of its text can be taken for an option. */
function planArgs(plan: Plan): string[] {
	return [
		...(plan.oneFileSystem ? ["--one-file-system"] : []),
		...(plan.skipUnchanged ? ["--skip-if-unchanged"] : []),
		...plan.excludes.map((pattern) => `--exclude=${pattern}`),
		...plan.tags.map((tag) => `--tag=${tag}`),
		"--",
		...plan.paths,
	];
}

export async function runBackup(plan: Plan, options: RunOptions, onProgress: OnProgress): Promise<RunResult> {
	let summary: Json = {};
	const { code, problems } = await runRestic(
		["backup", ...planArgs(plan)],
		options,
		(value) => {
			if (value.message_type === "status") onProgress(progressOf(value));
			else if (value.message_type === "summary") summary = value;
		},
		{ lock: true, accept: [3], unlimited: true },
	);
	const snapshot = text(summary.snapshot_id);
	const files = count(summary.total_files_processed);
	return {
		outcome: code === 0 ? "succeeded" : "warning",
		snapshot,
		files,
		totalFiles: files,
		changed: count(summary.files_new) + count(summary.files_changed),
		bytes: count(summary.total_bytes_processed),
		stored: count(summary.data_added_packed ?? summary.data_added),
		problem: code !== 0 ? problems : snapshot === "" ? "Nothing changed, so no snapshot was made." : "",
	};
}

export async function runCheck(percent: number, options: RunOptions, onProgress: OnProgress): Promise<RunResult> {
	onProgress({ phase: "working" });
	const args = percent === 0 ? [] : percent === 100 ? ["--read-data"] : ["--read-data-subset", `${percent}%`];
	let advice = "";
	try {
		await runRestic(
			["check", ...args],
			options,
			(value) => {
				if (value.message_type !== "summary") return;
				if (value.suggest_repair_index === true) advice = "Restic suggests `restic repair index`.";
				else if (value.suggest_prune === true) advice = "Restic suggests a cleanup (`restic prune`).";
			},
			{ lock: true, unlimited: true },
		);
	} catch (error) {
		if (!(error instanceof ResticError) || error.code !== 1) throw error;
		return { outcome: "failed", problem: [error.message, advice].filter(Boolean).join(" ") };
	}
	return { outcome: "succeeded", problem: advice };
}

export async function runForget(policy: Policy, options: RunOptions, onProgress: OnProgress): Promise<RunResult> {
	if (!hasKeepRule(policy))
		throw invalid("args", "restic: the policy has no keep rule", { message: messages.message("noPolicy") });
	onProgress({ phase: "working" });
	let removed = 0;
	let stored = 0;
	try {
		await runRestic(
			["forget", "--prune", ...policyArgs(policy)],
			options,
			(value) => {
				if (Array.isArray(value))
					for (const group of value as Json[]) removed += ((group.remove as unknown[] | null) ?? []).length;
				else if (value.message_type === "summary") stored = count((value.bytes as Json | undefined)?.remove_total);
			},
			{ lock: true, unlimited: true },
		);
	} catch (error) {
		if (!(error instanceof ResticError) || !error.message.includes(KEEPS_NOTHING)) throw error;
		return {
			outcome: "failed",
			problem: `The policy would leave a group of snapshots empty, so Restic removed none: ${error.message}`,
		};
	}
	return { outcome: "succeeded", removed, stored };
}

/**
 * Runs `restic restore` with a lock, so that no cleanup elsewhere removes what it reads; without one on storage that
 * can't be written.
 */
export async function restoring(
	args: readonly string[],
	options: RunOptions,
	onValue: (value: Json) => void,
): Promise<Ended> {
	try {
		return await runRestic(args, options, onValue, { lock: true, unlimited: true });
	} catch (error) {
		if (!(error instanceof ResticError) || error.code !== 1 || !/unable to create lock/i.test(error.message))
			throw error;
		return await runRestic(args, options, onValue, { unlimited: true });
	}
}

/** The snapshot's full ID and whether `path` is a folder in it. */
async function locate(
	snapshot: string,
	path: string,
	options: RunOptions,
): Promise<{ readonly id: string; readonly folder: boolean }> {
	let id = snapshot;
	let type = path === "/" ? "dir" : "";
	await runRestic(["ls", snapshot, path], options, (value) => {
		if (value.struct_type === "snapshot") id = text(value.id);
		else if (value.struct_type === "node" && value.path === path) type = text(value.type);
	});
	if (type === "") throw new Skipped("That path isn't in the snapshot.");
	return { id, folder: type === "dir" };
}

export async function runRestore(
	request: Omit<RestoreRequest, "target"> & { readonly target: string },
	options: RunOptions,
	onProgress: OnProgress,
): Promise<RunResult> {
	onProgress({ phase: "listing" });
	const path = snapshotPath(request.path);
	const { id, folder } = await locate(request.snapshot, path, options);
	// A folder's content goes into the target; a file goes there under its name.
	const from = folder
		? [`${id}:${path}`]
		: [`${id}:${posix.dirname(path)}`, "--include", literalPattern(`/${posix.basename(path)}`)];
	let summary: Json = {};
	await restoring(
		["restore", ...from, "--target", request.target, "--overwrite", request.overwrite, "--verify"],
		options,
		(value) => {
			if (value.message_type === "status") onProgress(progressOf(value));
			else if (value.message_type === "summary") summary = value;
		},
	);
	const skipped = count(summary.files_skipped);
	// With `if-changed` and `always`, what Restic skips is already the same.
	const kept = skipped > 0 && (request.overwrite === "never" || request.overwrite === "if-newer");
	return {
		outcome: kept ? "warning" : "succeeded",
		snapshot: id,
		files: count(summary.files_restored),
		totalFiles: count(summary.total_files) + skipped,
		bytes: count(summary.bytes_restored),
		problem: kept ? `${skipped} already there, left as they are.` : "",
	};
}

/** Removes the locks of Restic processes that are gone; one still running keeps its own. */
export async function runUnlock(options: RunOptions): Promise<RunResult> {
	await runRestic(["unlock"], options, () => {});
	return { outcome: "succeeded" };
}
