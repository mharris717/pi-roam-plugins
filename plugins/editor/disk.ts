// A file as `rcarmo.editor` reads and writes it on a machine (a local one or one behind pi-env, through its host's
// `ExecutionEnv`): its text and version, a save that only replaces the version it names, and its changes followed.

import { createHash } from "node:crypto";
import {
	appendedPath,
	type Context,
	invalid,
	isChordError,
	lastName,
	type MessageData,
	parentPath,
} from "@earendil-works/pi-roam/v1";
import { FILES_TEXT_MAX } from "@earendil-works/pi-roam/v1/files";
import type { FileError, Result } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { messages } from "./messages.ts";
import type { OnDisk, Saved } from "./own.ts";

/** Decodes UTF-8 strictly, a byte-order mark kept as text, so what is saved has the bytes that were read. */
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** The version of a file holding `bytes` (see `FileVersion`). */
export function versionOf(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

/** What file `path` (resolved: its last component is not followed) holds now. Throws a refusal for any failure but its absence. */
export async function readDisk(at: MachineHost, path: string, context: Context): Promise<OnDisk> {
	const opened = await at.env.openBinaryReader(path, { noFollow: true }, context);
	if (!opened.ok && opened.error.code === "not_found") return { kind: "missing" };
	const reader = must(opened);
	try {
		const { size } = must(await reader.info(context));
		if (size > FILES_TEXT_MAX) return { kind: "unsupported", why: "tooLarge", size };
		const bytes = must(await reader.read(0, size, context));
		if (bytes.includes(0)) return { kind: "unsupported", why: "notText", size };
		try {
			return { kind: "text", text: UTF8.decode(bytes), version: versionOf(bytes) };
		} catch {
			return { kind: "unsupported", why: "notText", size };
		}
	} finally {
		await reader.close(context);
	}
}

/**
 * Writes `text` to file `path` (resolved) if it holds version `base` (`undefined`: if there is none), else answers what
 * it holds. The file is written in place, as the agents' tools write it, so its mode, owner and hard links stay. The
 * caller runs one save of a file at a time; another program writing between the check and the write is the one race
 * left, and only as long as that takes.
 */
export async function saveDisk(
	at: MachineHost,
	path: string,
	{ text, base }: { readonly text: string; readonly base: string | undefined },
	context: Context,
): Promise<Saved> {
	const bytes = new TextEncoder().encode(text);
	if (bytes.length > FILES_TEXT_MAX)
		throw invalid("args", "editor: the text is too large", { message: messages.message("tooLarge") });
	const disk = await readDisk(at, path, context);
	const now = disk.kind === "text" ? disk.version : undefined;
	if (now !== base || (base === undefined && disk.kind !== "missing")) return { kind: "conflict", disk };
	const version = versionOf(bytes);
	if (version !== now) must(await at.env.writeFile(path, bytes, context));
	return { kind: "saved", version };
}

/**
 * Where a file at `path` that isn't there would go: its folder resolved through links, its name in it; `undefined` where
 * the folder isn't there either. Only for a person who may write anywhere on the machine: nothing checks the folder
 * against a place's.
 */
export async function missingPath(at: MachineHost, path: string, context: Context): Promise<string | undefined> {
	const folder = parentPath(path);
	if (folder === undefined) return path;
	const real = await at.env.canonicalPath(folder, context);
	if (!real.ok && real.error.code === "not_found") return undefined;
	return appendedPath(must(real), lastName(path)) ?? path;
}

/** How long a change on disk settles before the file is read: a program truncates a file before it writes it. */
const SETTLE_MS = 120;

/** How often a file is looked at where nothing watches it. */
const POLL_MS = 3_000;

/** How many looks go by before the machine is asked to watch the file again. */
const LOOKS_PER_WATCH = 10;

/**
 * Calls `changed` after each change of file `path`, until the returned function is called: by its machine's watcher, or,
 * while the machine can't be reached, has no watcher or lost it (a dropped connection), by looking at the file's size
 * and time every `POLL_MS`. `reach` finds the machine, and throws where it can't be reached.
 */
export async function followDisk(
	reach: (context: Context) => Promise<MachineHost>,
	path: string,
	changed: () => void,
	context: Context,
): Promise<() => void> {
	let stopped = false;
	let settling: ReturnType<typeof setTimeout> | undefined;
	let looking: ReturnType<typeof setTimeout> | undefined;
	let unwatch: (() => void) | undefined;

	/** Has the machine watch the file; whether it does. */
	const watch = async (): Promise<boolean> => {
		let failed = false;
		try {
			const at = await reach(context);
			const watching = await at.env.watch(
				[{ path }],
				(change) => {
					if (stopped || failed) return;
					if (change.kind === "failed") {
						failed = true;
						unwatch = undefined;
						look(undefined, 1);
						return;
					}
					clearTimeout(settling);
					settling = setTimeout(changed, SETTLE_MS);
				},
				context,
			);
			if (!watching.ok) return false;
			const stop = () => void watching.value.stop(context).catch(() => {});
			if (stopped) stop();
			else if (!failed) unwatch = stop;
			// One that failed already looks at the file by itself.
			return true;
		} catch {
			context.abortSignal?.throwIfAborted();
			return false;
		}
	};

	/** Looks at the file in `POLL_MS`, the `count`th time since it was last watched, and at `last` the time before. */
	const look = (last: string | undefined, count: number): void => {
		if (stopped) return;
		looking = setTimeout(async () => {
			try {
				const watched = count % LOOKS_PER_WATCH === 0 && (await watch());
				const now = watched ? undefined : await glance(reach, path, context);
				if (stopped) return;
				// Nobody looked while the watcher started, or before the first look.
				if (now === undefined || now !== last) changed();
				if (!watched) look(now, count + 1);
			} catch {
				// Only the follow's own end gets here.
			}
		}, POLL_MS);
	};

	if (!(await watch())) look(undefined, 1);
	return () => {
		stopped = true;
		clearTimeout(settling);
		clearTimeout(looking);
		unwatch?.();
	};
}

/** What tells one state of file `path` from another without reading it: its size and time, or why it has none. */
async function glance(
	reach: (context: Context) => Promise<MachineHost>,
	path: string,
	context: Context,
): Promise<string> {
	try {
		const { env } = await reach(context);
		const real = await env.canonicalPath(path, context);
		const info = real.ok ? await env.fileInfo(real.value, context) : real;
		return info.ok ? `${info.value.size} ${info.value.mtimeMs}` : info.error.code;
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		return String(error);
	}
}

/** `error` as the page says it: the refusal's own words where it has them. */
export function failureOf(error: unknown): OnDisk {
	const details = error instanceof Error ? error.message : String(error);
	const message = isChordError(error)
		? (error.details as { readonly message?: MessageData } | undefined)?.message
		: undefined;
	return message === undefined ? { kind: "failed", details } : { kind: "failed", message, details };
}

/** `result`'s value, or its failure as a refusal in the editor's words. */
export function must<T>(result: Result<T, FileError>): T {
	if (result.ok) return result.value;
	throw invalid("args", `editor: ${result.error.message}`, {
		message: messages.message("fileFailed", result.error.message),
	});
}
