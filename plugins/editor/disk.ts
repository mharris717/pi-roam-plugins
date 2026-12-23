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
 * Where a file at `path` that isn't there would go: its folder resolved through links, its name in it. Only for a
 * person who may write anywhere on the machine: nothing checks the folder against a place's.
 */
export async function missingPath(at: MachineHost, path: string, context: Context): Promise<string> {
	const folder = parentPath(path);
	if (folder === undefined) return path;
	return appendedPath(must(await at.env.canonicalPath(folder, context)), lastName(path)) ?? path;
}

/** How long a change on disk settles before the file is read: a program truncates a file before it writes it. */
const SETTLE_MS = 120;

/** How often a file is read where the machine can't watch it, or stopped watching it. */
const POLL_MS = 3_000;

/**
 * Calls `changed` after each change of file `path` on `at`, until the returned function is called: by the machine's
 * watcher, or every `POLL_MS` where it has none or it failed (a dropped connection).
 */
export async function followDisk(
	at: MachineHost,
	path: string,
	changed: () => void,
	context: Context,
): Promise<() => void> {
	let stopped = false;
	let settling: ReturnType<typeof setTimeout> | undefined;
	let polling: ReturnType<typeof setInterval> | undefined;
	const poll = () => {
		if (!stopped) polling ??= setInterval(changed, POLL_MS);
	};
	const watching = await at.env.watch(
		[{ path }],
		(change) => {
			if (stopped) return;
			if (change.kind === "failed") return poll();
			clearTimeout(settling);
			settling = setTimeout(changed, SETTLE_MS);
		},
		context,
	);
	if (!watching.ok) poll();
	return () => {
		stopped = true;
		clearTimeout(settling);
		clearInterval(polling);
		if (watching.ok) void watching.value.stop(context);
	};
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
