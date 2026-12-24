// Files between Telegram and the machine a session works on. One sent to the bot lands where one attached in the
// composer does: the session's folder in the machine's uploads folder, under a random prefix. One an answer links to
// leaves the machine only from the session's own folders or that uploads folder, links resolved (`reachablePath`):
// what an agent names elsewhere on the machine is never read.

import { randomBytes } from "node:crypto";
import {
	appendedPath,
	type Context,
	type Ctx,
	lastName,
	type PiRoamPrincipal,
	type Reference,
	resolvedPath,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { Things } from "@earendil-works/pi-roam/v1/server";
import { type MachineHost, type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { foldersNow, PlaceFoldersOf, reachablePath } from "@earendil-works/pi-roam/v1/server/files";
import { MAX_PHOTO, MAX_UPLOAD, type Outgoing } from "./bot-api.ts";

/** How a session's machine is reached. */
export type Machines = { readonly things: Reference<typeof Things>; readonly keep: () => MachineKeep };

/** Keeps `bytes` as `name` for `session` on the machine it works on; the file's full path there. */
export async function received(
	{ things, keep }: Machines,
	session: SessionId,
	location: Location,
	name: string,
	bytes: Uint8Array,
	ctx: Context,
): Promise<string> {
	const at = await reachMachine(things, keep(), session, location.machine, ctx);
	if (at === undefined) throw new Error("telegram: the session's machine isn't there");
	const folder = appendedPath(at.uploads, session)!;
	must(await at.env.createDir(folder, { recursive: true }, ctx));
	const real = must(await at.env.canonicalPath(folder, ctx));
	const path = appendedPath(real, `${randomBytes(4).toString("hex")}-${safeName(name)}`)!;
	must(await at.env.writeFile(path, bytes, ctx));
	return path;
}

/** What reading a file an answer names came to: its bytes, one Telegram won't take, or none of the session's. */
export type Read = { readonly kind: "file"; readonly file: Outgoing } | { readonly kind: "refused" | "none" };

/** Reads file `path` (full, `~/…` or from the session's folder) of `session`'s machine, as an answer names it. */
export async function linkedFile(
	{ things, keep }: Machines,
	session: SessionId,
	location: Location,
	path: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Read> {
	const at = await reachMachine(things, keep(), session, location.machine, ctx);
	if (at === undefined) return { kind: "none" };
	const full = path.startsWith("~/") ? appendedPath(at.home, path.slice(2)) : resolvedPath(location.folder, path);
	if (full === undefined) return { kind: "none" };
	const real = await reachable(at, session, location, full, ctx);
	if (real === undefined) return { kind: "none" };
	const info = await at.env.fileInfo(real, ctx);
	if (!info.ok || info.value.kind !== "file") return { kind: "none" };
	if (info.value.size === 0 || info.value.size > MAX_UPLOAD) return { kind: "refused" };
	const bytes = await at.env.readBinaryFile(real, ctx);
	if (!bytes.ok || bytes.value.length > MAX_UPLOAD) return { kind: "refused" };
	const name = lastName(full);
	return { kind: "file", file: { name, bytes: bytes.value, mimeType: mimeOf(name) } };
}

/** `path` with its links resolved, where the session's folders or its uploads hold it. */
async function reachable(
	at: MachineHost,
	session: SessionId,
	{ machine }: Location,
	path: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string | undefined> {
	const place = await ctx.get(PlaceFoldersOf, { workspace: session, machine });
	try {
		return await reachablePath(at, { kind: "read", folders: await foldersNow(place, ctx) }, session, path, ctx);
	} catch {
		ctx.abortSignal?.throwIfAborted();
		return undefined;
	} finally {
		place.release();
	}
}

/** Whether Telegram shows `file` as a photo: a still image of a kind and size it takes. */
export function isPhoto({ mimeType, bytes }: Outgoing): boolean {
	return bytes.length <= MAX_PHOTO && /^image\/(png|jpeg|webp)$/.test(mimeType);
}

/**
 * `name` as a file's name on any machine: no folders, no control or reserved characters, at most 120 units and 200 bytes: a file
 * system takes 255, and a prefix comes before it.
 */
export function safeName(name: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it takes out.
	const plain = name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
	if (plain === "") return "file";
	const extension = /\.[^.]{1,15}$/.exec(plain.slice(1))?.[0] ?? "";
	let stem = "";
	// By characters, never inside one.
	for (const character of plain.slice(0, plain.length - extension.length)) {
		const longer = `${stem}${character}`;
		if (longer.length + extension.length > 120 || Buffer.byteLength(longer + extension) > 200) break;
		stem = longer;
	}
	return `${stem}${extension}`;
}

const MIME: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	svg: "image/svg+xml",
	pdf: "application/pdf",
	json: "application/json",
	csv: "text/csv",
	md: "text/markdown",
	txt: "text/plain",
	html: "text/html",
	zip: "application/zip",
	mp3: "audio/mpeg",
	mp4: "video/mp4",
};

function mimeOf(name: string): string {
	return MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";
}

function must<T>(
	result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { message: string } },
): T {
	if (result.ok) return result.value;
	throw new Error(`telegram: ${result.error.message}`);
}
