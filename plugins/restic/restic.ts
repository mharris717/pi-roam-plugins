// Runs the server's `restic` against one repository and reads its JSON. Every command is a read (`--no-lock`), so a
// read-only repository works and nothing here can hold up a backup.

import { spawn } from "node:child_process";
import { delimiter, posix } from "node:path";
import { createInterface } from "node:readline";
import { invalid, type MessageData } from "@earendil-works/pi-roam/v1";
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
} from "./contract.ts";
import { messages } from "./messages.ts";

/** Everything needed to open a repository; held in memory only while a command runs. */
export interface Access {
	readonly location: string;
	readonly password: string;
	readonly credentials: readonly Credential[];
}

export interface RunOptions {
	readonly access: Access | undefined;
	readonly cacheDir: string;
	readonly signal?: AbortSignal | undefined;
	readonly timeoutMs?: number;
}

const BROWSE_TIMEOUT_MS = 3 * 60_000;
export const DRILL_TIMEOUT_MS = 12 * 60 * 60_000;
const KILL_GRACE_MS = 5_000;
const MAX_PROBLEMS = 5;

/** Where package managers put `restic` that a service's PATH often lacks. */
const EXTRA_PATH = ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin"];

/** What Restic and the programs it starts (`ssh`, `rclone`) need of the server's environment, and nothing else. */
const INHERITED = [
	"HOME",
	"USER",
	"LOGNAME",
	"LANG",
	"LC_ALL",
	"TMPDIR",
	"SSH_AUTH_SOCK",
	"XDG_CONFIG_HOME",
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"NO_PROXY",
	"http_proxy",
	"https_proxy",
	"no_proxy",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
];

function environment(access: Access | undefined): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {
		PATH: [process.env.PATH ?? "", ...EXTRA_PATH].filter(Boolean).join(delimiter),
	};
	for (const name of INHERITED) if (process.env[name] !== undefined) env[name] = process.env[name];
	if (access !== undefined) {
		for (const { name, value } of access.credentials) env[name] = value;
		env.RESTIC_REPOSITORY = access.location;
		env.RESTIC_PASSWORD = access.password;
	}
	return env;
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

function failure(code: number, detail: string, items?: ReadonlySet<string>): ResticError {
	switch (code) {
		case 10:
			return new ResticError(code, detail, messages.message("noRepository"));
		case 11:
			return new ResticError(code, detail, messages.message("locked"));
		case 12:
			return new ResticError(code, detail, messages.message("wrongPassword"));
		default:
			return new ResticError(code, detail, messages.message("resticFailed", detail), items);
	}
}

type Json = Record<string, unknown>;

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
	const said = String(value.message ?? inner?.message ?? "");
	const item = text(value.item);
	return { text: item === "" ? said : `${item}: ${said}`, item };
}

/** Runs `restic <args>`, handing each JSON line of its output to `onValue`; throws a `ResticError` if it fails. */
export function runRestic(args: readonly string[], options: RunOptions, onValue: (value: Json) => void): Promise<void> {
	return runLines(args, options, (line) => {
		const value = parsed(line);
		if (value !== undefined) onValue(value);
	});
}

async function runLines(
	args: readonly string[],
	{ access, cacheDir, signal, timeoutMs = BROWSE_TIMEOUT_MS }: RunOptions,
	onLine: (line: string) => void,
): Promise<void> {
	if (signal?.aborted) throw new ResticError(130, "cancelled", messages.message("cancelled"));
	const child = spawn("restic", ["--json", "--no-lock", "--cache-dir", cacheDir, ...args], {
		env: environment(access),
		stdio: ["ignore", "pipe", "pipe"],
		// A group of its own, so the `ssh` or `rclone` it starts ends with it.
		detached: true,
	});
	let stopped: "cancelled" | "timedOut" | undefined;
	let killTimer: NodeJS.Timeout | undefined;
	const kill = (name: NodeJS.Signals) => {
		try {
			if (child.pid !== undefined) process.kill(-child.pid, name);
		} catch {
			// Already gone.
		}
	};
	const stop = (why: "cancelled" | "timedOut") => {
		if (stopped !== undefined) return;
		stopped = why;
		kill("SIGTERM");
		killTimer = setTimeout(() => kill("SIGKILL"), KILL_GRACE_MS);
	};
	const onAbort = () => stop("cancelled");
	signal?.addEventListener("abort", onAbort, { once: true });
	const timer = setTimeout(() => stop("timedOut"), timeoutMs);

	const problems: string[] = [];
	const items = new Set<string>();
	let broken: unknown;
	const exited = new Promise<number>((resolve, reject) => {
		child.once("error", reject);
		child.once("close", (code) => resolve(code ?? 1));
	});
	createInterface({ input: child.stderr }).on("line", (line) => {
		const problem = problemOf(line);
		if (problem.item !== "") items.add(problem.item);
		if (problem.text !== "" && problems.length < MAX_PROBLEMS) problems.push(problem.text);
	});
	createInterface({ input: child.stdout }).on("line", (line) => {
		if (stopped !== undefined || broken !== undefined) return;
		try {
			onLine(line);
		} catch (error) {
			// A reader that has seen enough (a listing over its bound) ends the command.
			broken = error;
			stop("cancelled");
		}
	});
	try {
		const code = await exited;
		if (broken !== undefined) throw broken;
		if (stopped !== undefined) throw new ResticError(130, stopped, messages.message(stopped));
		if (code !== 0)
			throw failure(code, redacted(problems.join("; ") || `exit code ${code}`, access).slice(0, 1_000), items);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT")
			throw new ResticError(127, "restic is not installed", messages.message("notInstalled"));
		throw error;
	} finally {
		clearTimeout(timer);
		clearTimeout(killTimer);
		signal?.removeEventListener("abort", onAbort);
	}
}

/** The one JSON value a command such as `snapshots` prints. */
async function single(args: readonly string[], options: RunOptions): Promise<unknown> {
	let answer: unknown;
	await runRestic(args, options, (value) => {
		answer ??= value;
	});
	return answer;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const count = (value: unknown): number => (typeof value === "number" ? value : 0);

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

/** The keep rules as `restic forget` takes them. */
function policyArgs(policy: Policy): string[] {
	const args = ["--group-by", policy.groupBy];
	for (const rule of ["last", "hourly", "daily", "weekly", "monthly", "yearly"] as const)
		if (policy[rule] > 0) args.push(`--keep-${rule}`, String(policy[rule]));
	if (policy.within !== "") args.push("--keep-within", policy.within);
	for (const tag of policy.tags) args.push(`--keep-tag=${tag}`);
	return args;
}

export async function checkRetention(policy: Policy, options: RunOptions, now = Date.now()): Promise<RetentionReport> {
	if (!hasKeepRule(policy))
		throw invalid("args", "restic: the policy has no keep rule", { message: messages.message("noPolicy") });
	// `--dry-run`: Restic works out the answer and removes nothing.
	const raw = (await single(["forget", "--dry-run", ...policyArgs(policy)], options)) as Json[] | undefined;
	const groups = (raw ?? []).map((group) => {
		const keep = ((group.keep as Json[] | null) ?? []).map(snapshotOf);
		const remove = ((group.remove as Json[] | null) ?? []).map(snapshotOf).sort(newestFirst);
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
	return { checkedAt: new Date(now).toISOString(), groups };
}
