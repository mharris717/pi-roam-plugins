// Runs `restic` on a machine against one repository and reads its JSON. Commands that only read take no lock, so they
// work beside a backup and on storage that can't be written; the others lock the repository as Restic does by itself.

import { createHash } from "node:crypto";
import { posix } from "node:path";
import { type Context, invalid, type MessageData, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import {
	type Change,
	type Comparison,
	type Credential,
	type Entry,
	hasKeepRule,
	type Listing,
	MAX_ROWS,
	type Policy,
	type RetentionReport,
	type Snapshot,
	type Snapshots,
	type Stats,
} from "./contract.ts";
import { messages } from "./messages.ts";

/** Everything needed to open a repository; held in memory only while a command runs. */
export interface Access {
	readonly location: string;
	readonly password: string;
	readonly credentials: readonly Credential[];
}

export interface RunOptions {
	/** The machine `restic` runs on. */
	readonly env: ExecutionEnv;
	readonly access: Access | undefined;
	/** Its cancellation ends the command. */
	readonly context: Context;
	readonly timeoutSeconds?: number;
}

/** How a command that isn't a plain read runs. */
export interface CommandOptions {
	/** Whether it locks the repository. */
	readonly lock?: boolean;
	/** A backup's 3: a snapshot was made, though some files couldn't be read. */
	readonly accept?: readonly number[];
	/** For work of any length: no time limit. */
	readonly unlimited?: boolean;
}

/** What a command that ended well still complained about. */
export interface Ended {
	readonly code: number;
	readonly problems: string;
}

const READ_TIMEOUT_SECONDS = 180;
/**
 * How long a command that someone waits for may go on trying its storage again. Restic itself goes on for many minutes,
 * which suits a backup at night.
 */
const RETRY_MS = 15_000;
/** Restic's line for a try that failed, with the reason after it. */
const RETRYING = /retrying after [^:]+: (.+)$/;
/** Its line for a try that got through after all. */
const RECOVERED = /operation successful after \d+ retries$/;
const MAX_PROBLEMS = 5;
/** A shell's code for a program it didn't find. */
const NOT_FOUND = 127;

/**
 * Starts Restic with the folders package managers put it in, which a service's PATH often lacks. The password comes
 * from this plugin alone, whatever the machine's own profile sets. Secrets are in the environment, which the machine
 * shows to its own user only; arguments are for everyone to see.
 */
const START = [
	'PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin"',
	"export PATH",
	"unset RESTIC_PASSWORD_FILE RESTIC_PASSWORD_COMMAND RESTIC_REPOSITORY_FILE RESTIC_KEY_HINT",
	'exec restic "$@"',
].join("; ");

function environment(access: Access | undefined): Record<string, string> {
	if (access === undefined) return {};
	return {
		...Object.fromEntries(access.credentials.map(({ name, value }) => [name, value])),
		RESTIC_REPOSITORY: access.location,
		RESTIC_PASSWORD: access.password,
		RESTIC_PROGRESS_FPS: "1",
	};
}

/** A command that failed: `detail` is Restic's own words, without any secret it was given. */
export class ResticError extends Error {
	readonly code: number;
	readonly reason: MessageData;
	/** The files Restic named as failed: a damaged one is often on disk whole in size, with a hole in it. */
	readonly items: ReadonlySet<string>;
	constructor(code: number, detail: string, reason: MessageData, items: ReadonlySet<string> = new Set()) {
		super(detail);
		this.code = code;
		this.reason = reason;
		this.items = items;
	}
}

/** `error` as the refusal a caller reads. */
export function refusal(error: unknown): unknown {
	if (!(error instanceof ResticError)) return error;
	return invalid("args", `restic: ${error.message}`, { message: error.reason });
}

function redacted(text: string, access: Access | undefined): string {
	const secrets = access === undefined ? [] : [access.password, ...access.credentials.map(({ value }) => value)];
	return secrets
		.filter((secret) => secret.length >= 4)
		.sort((a, b) => b.length - a.length)
		.reduce((clean, secret) => clean.replaceAll(secret, "***"), text);
}

/** Restic's own exit code for a location without a repository. */
export const NO_REPOSITORY = 10;

function failure(code: number, detail: string, items?: ReadonlySet<string>): ResticError {
	switch (code) {
		case NO_REPOSITORY:
			return new ResticError(code, detail, messages.message("noRepository"));
		case 11:
			return new ResticError(code, detail, messages.message("locked"));
		case 12:
			return new ResticError(code, detail, messages.message("wrongPassword"));
		default:
			return new ResticError(code, detail, messages.message("resticFailed", detail), items);
	}
}

export type Json = Record<string, unknown>;

/** A line of Restic's as an object; `undefined` for its plain-text lines. */
function parsed(line: string): Json | undefined {
	try {
		const value: unknown = JSON.parse(line);
		return typeof value === "object" && value !== null ? (value as Json) : undefined;
	} catch {
		return undefined;
	}
}

/** What an error line says and of which file: `exit_error` has its message at the top, `error` one level down. */
function problemOf(line: string): { readonly text: string; readonly item: string } {
	const value = parsed(line);
	if (value === undefined) return { text: line.trim(), item: "" };
	const inner = value.error as Json | undefined;
	const said = String(value.message ?? inner?.message ?? "")
		.replace(/\s+/g, " ")
		.trim();
	const item = text(value.item);
	return { text: item === "" ? said : `${item}: ${said}`, item };
}

/** Calls `onLine` with each line of the chunks it is given; `end` hands on what came after the last line break. */
export function lineSplitter(onLine: (line: string) => void): { push(text: string): void; end(): void } {
	let parts: string[] = [];
	return {
		push(text) {
			const lines = text.split("\n");
			const rest = lines.pop() ?? "";
			for (const line of lines) {
				parts.push(line);
				const whole = parts.join("");
				parts = [];
				onLine(whole);
			}
			if (rest !== "") parts.push(rest);
		},
		end() {
			if (parts.length > 0) onLine(parts.join(""));
			parts = [];
		},
	};
}

/** Runs `restic <args>`, handing each JSON line of its output to `onValue`; throws a `ResticError` if it fails. */
export function runRestic(
	args: readonly string[],
	options: RunOptions,
	onValue: (value: Json) => void,
	command: CommandOptions = {},
): Promise<Ended> {
	return runLines(
		args,
		options,
		(line) => {
			const value = parsed(line);
			if (value !== undefined) onValue(value);
		},
		command,
	);
}

async function runLines(
	args: readonly string[],
	{ env, access, context, timeoutSeconds = READ_TIMEOUT_SECONDS }: RunOptions,
	onLine: (line: string) => void,
	{ lock = false, accept = [], unlimited = false }: CommandOptions = {},
): Promise<Ended> {
	const cancelled = () => new ResticError(130, "cancelled", messages.message("cancelled"));
	if (context.abortSignal?.aborted) throw cancelled();
	const run = withCancel(context);
	const problems: string[] = [];
	const items = new Set<string>();
	let broken: { readonly error: unknown } | undefined;
	let retrying: { readonly since: number; reason: string } | undefined;
	const noStorage = (reason: string) => {
		const clean = redacted(reason, access).slice(0, 1_000);
		return new ResticError(1, clean, messages.message("noStorage", clean));
	};
	const out = lineSplitter((line) => {
		if (broken !== undefined) return;
		try {
			onLine(line);
		} catch (error) {
			// A reader that has seen enough (a listing over its bound) ends the command.
			broken = { error };
			run.cancel();
		}
	});
	const errors = lineSplitter((line) => {
		const problem = problemOf(line);
		if (problem.item !== "") items.add(problem.item);
		if (RECOVERED.test(problem.text)) {
			retrying = undefined;
			return;
		}
		const [, reason] = RETRYING.exec(problem.text) ?? [];
		if (reason !== undefined) {
			// Not a problem by itself: the next try may get through.
			retrying ??= { since: Date.now(), reason };
			retrying.reason = reason;
			if (unlimited || broken !== undefined || Date.now() - retrying.since < RETRY_MS) return;
			broken = { error: noStorage(reason) };
			run.cancel();
			return;
		}
		// Restic says some problems twice: once when it lists a folder, once when it reads it.
		if (problem.text !== "" && problems.length < MAX_PROBLEMS && !problems.includes(problem.text))
			problems.push(problem.text);
	});
	const locking = lock ? ["--retry-lock", "5m"] : ["--no-lock"];
	const result = await env.exec(
		["/bin/sh", "-c", START, "sh", "--json", ...locking, ...args],
		{
			cwd: "/",
			env: environment(access),
			...(unlimited ? {} : { timeout: timeoutSeconds }),
			onOutput: (chunk, _context, { stream }) => (stream === "stdout" ? out : errors).push(chunk),
		},
		run.context,
	);
	if (result.ok) {
		out.end();
		errors.end();
	}
	if (broken !== undefined) throw broken.error;
	if (context.abortSignal?.aborted) throw cancelled();
	const said = redacted(problems.join("; ") || (retrying?.reason ?? ""), access).slice(0, 1_000);
	if (!result.ok) {
		if (result.error.code === "timeout")
			throw retrying === undefined
				? new ResticError(130, "timed out", messages.message("timedOut"))
				: noStorage(retrying.reason);
		throw failure(1, redacted(result.error.message, access).slice(0, 1_000));
	}
	const { exitCode } = result.value;
	if (exitCode === 0 || accept.includes(exitCode)) return { code: exitCode, problems: said };
	if (exitCode === NOT_FOUND)
		throw new ResticError(exitCode, "restic is not installed", messages.message("notInstalled"));
	throw failure(exitCode, said || `exit code ${exitCode}`, items);
}

/** The one JSON value a command such as `snapshots` prints. */
async function single(args: readonly string[], options: RunOptions): Promise<unknown> {
	let answer: unknown;
	await runRestic(args, options, (value) => {
		answer ??= value;
	});
	return answer;
}

export const text = (value: unknown): string => (typeof value === "string" ? value : "");
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
export const count = (value: unknown): number => (typeof value === "number" ? value : 0);

function snapshotOf(raw: Json): Snapshot {
	const summary = raw.summary as Json | undefined;
	return {
		id: text(raw.id),
		shortId: text(raw.short_id),
		time: text(raw.time),
		host: text(raw.hostname),
		user: text(raw.username),
		paths: texts(raw.paths),
		tags: texts(raw.tags),
		files: summary === undefined ? null : count(summary.total_files_processed),
		bytes: summary === undefined ? null : count(summary.total_bytes_processed),
	};
}

const newestFirst = (a: { readonly time: string }, b: { readonly time: string }) =>
	Date.parse(b.time) - Date.parse(a.time);

/** Refuses a Restic whose JSON and exit codes this plugin can't rely on; answers its minor version. */
export async function checkVersion(options: RunOptions): Promise<number> {
	const answer = (await single(["version"], options)) as Json | undefined;
	const [, major = "0", minor = "0"] = /^(\d+)\.(\d+)/.exec(text(answer?.version)) ?? [];
	if (Number(major) === 0 && Number(minor) < 17)
		throw new ResticError(1, "restic is older than 0.17", messages.message("tooOld"));
	return Number(major) > 0 ? Number.POSITIVE_INFINITY : Number(minor);
}

/** The repository's own ID, read from its encrypted configuration: the password opened it. */
export async function repositoryId(options: RunOptions): Promise<string> {
	// `cat` prints its JSON over several lines.
	const lines: string[] = [];
	await runLines(["cat", "config"], options, (line) => lines.push(line));
	const id = text(parsed(lines.join("\n"))?.id);
	if (id === "") throw failure(1, "the repository has no ID");
	return id;
}

/** Makes a new repository; one already there is refused by Restic. */
export async function initialise(options: RunOptions): Promise<void> {
	await runRestic(["init"], options, () => {}, { lock: true });
}

export async function snapshots(options: RunOptions): Promise<Snapshots> {
	const all = (((await single(["snapshots"], options)) as Json[] | undefined) ?? []).map(snapshotOf).sort(newestFirst);
	return { snapshots: all.slice(0, MAX_ROWS), total: all.length };
}

/** `path` inside a snapshot, without `.` and `..` parts. */
export function snapshotPath(path: string): string {
	if (!path.startsWith("/") || path.includes("\0"))
		throw invalid("args", "restic: the path must be absolute", { message: messages.message("badPath") });
	const normal = posix.normalize(path);
	return normal.length > 1 ? normal.replace(/\/$/, "") : normal;
}

/** `path` as a Restic include pattern matching only itself. */
export function literalPattern(path: string): string {
	return path.replace(/[\\*?[\]]/g, "\\$&");
}

export async function list(snapshot: string, folder: string, options: RunOptions): Promise<Listing> {
	const path = snapshotPath(folder);
	const entries: Entry[] = [];
	let id = snapshot;
	let total = 0;
	let found = path === "/";
	await runRestic(["ls", snapshot, path], options, (value) => {
		if (value.struct_type === "snapshot") {
			id = text(value.id);
			return;
		}
		if (value.struct_type !== "node") return;
		// Restic names the folder itself first.
		if (value.path === path) {
			found = true;
			if (value.type === "dir") return;
		}
		total++;
		if (entries.length < MAX_ROWS) entries.push(entryOf(value));
	});
	if (!found)
		throw invalid("args", `restic: ${path} is not in the snapshot`, { message: messages.message("noSuchPath") });
	return { snapshot: id, path, entries, total };
}

function entryOf(raw: Json): Entry {
	return {
		name: text(raw.name),
		path: text(raw.path),
		type: text(raw.type),
		size: raw.type === "file" ? count(raw.size) : null,
		modified: text(raw.mtime),
		permissions: text(raw.permissions),
	};
}

export async function diff(from: string, to: string, options: RunOptions): Promise<Comparison> {
	const changes: Change[] = [];
	const tally = { added: 0, removed: 0, changed: 0 };
	let ids = { from, to };
	let bytes = { added: 0, removed: 0 };
	await runRestic(["diff", from, to], options, (value) => {
		if (value.message_type === "change") {
			const modifier = text(value.modifier);
			const kind = modifier === "+" ? "added" : modifier === "-" ? "removed" : "changed";
			tally[kind]++;
			if (changes.length < MAX_ROWS) changes.push({ path: text(value.path), kind, modifier });
		} else if (value.message_type === "statistics") {
			ids = { from: text(value.source_snapshot), to: text(value.target_snapshot) };
			bytes = { added: count((value.added as Json).bytes), removed: count((value.removed as Json).bytes) };
		}
	});
	return {
		...ids,
		...tally,
		addedBytes: bytes.added,
		removedBytes: bytes.removed,
		changes,
		total: tally.added + tally.removed + tally.changed,
	};
}

/** What the repository takes on its storage. */
export async function stats(options: RunOptions): Promise<Stats> {
	const raw = ((await single(["stats", "--mode", "raw-data"], options)) as Json | undefined) ?? {};
	const stored = count(raw.total_size);
	return {
		snapshots: count(raw.snapshots_count),
		stored,
		// Absent for a repository of the first format, which holds nothing compressed.
		uncompressed: count(raw.total_uncompressed_size) || stored,
	};
}

/** The keep rules as `restic forget` takes them. */
export function policyArgs(policy: Policy): string[] {
	const args = ["--group-by", policy.groupBy];
	for (const rule of ["last", "hourly", "daily", "weekly", "monthly", "yearly"] as const)
		if (policy[rule] > 0) args.push(`--keep-${rule}`, String(policy[rule]));
	if (policy.within !== "") args.push("--keep-within", policy.within);
	for (const tag of policy.tags) args.push(`--keep-tag=${tag}`);
	return args;
}

/** How Restic refuses a policy that would empty a group. */
export const KEEPS_NOTHING = "refusing to delete last snapshot";

export async function checkRetention(policy: Policy, options: RunOptions, now = Date.now()): Promise<RetentionReport> {
	if (!hasKeepRule(policy))
		throw invalid("args", "restic: the policy has no keep rule", { message: messages.message("noPolicy") });
	// `--dry-run`: Restic works out the answer and removes nothing.
	const ask = async (extra: readonly string[]) =>
		((await single(["forget", "--dry-run", ...policyArgs(policy), ...extra], options)) as Json[] | undefined) ?? [];
	// Restic refuses to answer at all when a group would keep nothing. Asked to keep each group's last one as well, it
	// answers, and says which it kept for that alone.
	let padded = false;
	const raw = await ask([]).catch((error: unknown) => {
		if (!(error instanceof ResticError) || policy.last > 0 || !error.message.includes(KEEPS_NOTHING)) throw error;
		padded = true;
		return ask(["--keep-last", "1"]);
	});
	const due: string[] = [];
	const groups = raw.map((group) => {
		const spared = new Set(
			padded
				? ((group.reasons as Json[] | null) ?? [])
						.filter(({ matches }) => texts(matches).every((match) => match === "last snapshot"))
						.map(({ snapshot }) => text((snapshot as Json).id))
				: [],
		);
		const isSpared = ({ id }: Snapshot) => spared.has(id);
		const kept = ((group.keep as Json[] | null) ?? []).map(snapshotOf);
		const keep = kept.filter((snapshot) => !isSpared(snapshot));
		const remove = [...((group.remove as Json[] | null) ?? []).map(snapshotOf), ...kept.filter(isSpared)].sort(
			newestFirst,
		);
		due.push(...remove.map(({ id }) => id));
		const newest = [...keep, ...remove].sort(newestFirst)[0]?.time ?? "";
		const age = now - Date.parse(newest);
		return {
			host: text(group.host),
			paths: texts(group.paths),
			tags: texts(group.tags),
			newest,
			stale: policy.maxAgeHours > 0 && !(age <= policy.maxAgeHours * 3_600_000),
			keep: keep.length,
			remove: remove.length,
			removable: remove.slice(0, 100),
		};
	});
	return {
		checkedAt: new Date(now).toISOString(),
		groups,
		due: createHash("sha256").update(due.sort().join("\n")).digest("hex"),
	};
}
