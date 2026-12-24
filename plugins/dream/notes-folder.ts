// The notes folder on its machine: what Markdown is in it, and reads and writes that stay inside it. Links are never
// followed out: a file counts only while its real path is under the folder's own.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { DREAM_FOLDER, isMarkdown, isNotePath, revisionOf } from "./notes.ts";

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_FILES = 5_000;
const MAX_DEPTH = 12;
/** How many Dreams' replaced and pruned notes are kept. */
const KEPT_BACKUPS = 14;

/** Folders that hold no notes. */
const LEFT_OUT = new Set(["node_modules"]);

export interface NoteFile {
	readonly path: string;
	readonly size: number;
	readonly mtimeMs: number;
}

export interface NoteText {
	readonly text: string;
	readonly revision: string;
}

/** A note that isn't the one the caller read: changed, gone, or there where none was. */
export class NoteChanged extends Error {}

/** A path that can't hold a note: what is above it is a file, or a link that may lead out of the notes. */
class PathBlocked extends Error {}

/** Whether `error` is about the one path it came from, so that other notes may still be written. */
export function isOfPath(error: unknown): error is Error {
	if (error instanceof PathBlocked) return true;
	if (!(error instanceof Error)) return false;
	const { code } = error as { readonly code?: unknown };
	return (
		["not_directory", "is_directory", "permission_denied", "invalid"].includes(String(code)) ||
		/\b(?:ENAMETOOLONG|ENOTDIR|EISDIR)\b/.test(error.message)
	);
}

export class NotesFolder {
	readonly #env: ExecutionEnv;
	readonly #root: string;

	private constructor(env: ExecutionEnv, root: string) {
		this.#env = env;
		this.#root = root;
	}

	/** Opens `folder`: rejects when it isn't there or is no folder. */
	static async open(env: ExecutionEnv, folder: string, context: Context): Promise<NotesFolder> {
		const root = unwrap(await env.canonicalPath(folder, context));
		const info = unwrap(await env.fileInfo(root, context));
		if (info.kind !== "directory") throw new Error(`${folder} is not a folder`);
		return new NotesFolder(env, root);
	}

	/** The Markdown files below the folder, by path, and how many were left out. */
	async list(context: Context): Promise<{ readonly files: NoteFile[]; readonly skipped: number }> {
		const files: NoteFile[] = [];
		let skipped = 0;
		const walk = async (parts: readonly string[]): Promise<void> => {
			const listed = await this.#env.listDir(await this.#join(parts, context), context);
			if (!listed.ok) {
				// The folder itself must be readable; one below it that isn't is left out.
				if (parts.length === 0) throw listed.error;
				skipped++;
				return;
			}
			for (const entry of listed.value.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
				if (entry.name.startsWith(".") || LEFT_OUT.has(entry.name)) continue;
				const below = [...parts, entry.name];
				if (entry.kind === "directory") {
					if (below.length < MAX_DEPTH) await walk(below);
					else skipped++;
				} else if (entry.kind === "file" && isMarkdown(entry.name)) {
					const path = below.join("/");
					if (entry.size > MAX_FILE_BYTES || files.length >= MAX_FILES || !isNotePath(path)) skipped++;
					else files.push({ path, size: entry.size, mtimeMs: entry.mtimeMs });
				}
			}
		};
		await walk([]);
		return { files, skipped };
	}

	/** The note at `path` as it is now; none when it is no file there. */
	async read(path: string, context: Context): Promise<NoteText | undefined> {
		if (!isNotePath(path)) return undefined;
		const real = await this.#realPath(path, context);
		if (real === undefined) return undefined;
		const info = await this.#env.fileInfo(real, context);
		if (!info.ok) {
			if (isMissing(info.error)) return undefined;
			throw info.error;
		}
		if (info.value.kind !== "file" || info.value.size > MAX_FILE_BYTES) return undefined;
		const read = await this.#env.readTextFile(real, context);
		if (!read.ok) {
			if (isMissing(read.error)) return undefined;
			throw read.error;
		}
		return { text: read.value, revision: revisionOf(read.value) };
	}

	/**
	 * Writes the note at `path` whole, in one rename. `expected` is the revision it replaces, `null` for a new note: a
	 * note that isn't that any more is left as it is (`NoteChanged`).
	 */
	async write(path: string, text: string, expected: string | null, context: Context): Promise<void> {
		if (!isNotePath(path)) throw new Error(`${path} is no path for a note`);
		const parts = path.split("/");
		await this.#makeFolder(parts.slice(0, -1), context);
		await this.#makeFolder([DREAM_FOLDER], context);
		const target = await this.#join(parts, context);
		const draft = await this.#join([DREAM_FOLDER, `draft-${crypto.randomUUID()}.tmp`], context);
		unwrap(await this.#env.writeFile(draft, text, context));
		try {
			await this.#expect(path, target, expected, context);
			unwrap(await this.#env.renameFile(draft, target, context));
		} catch (error) {
			await this.#env.remove(draft, { force: true }, context);
			throw error;
		}
	}

	/** Keeps a copy of the note at `path` in backup `stamp`. */
	async backUp(path: string, text: string, stamp: string, context: Context): Promise<void> {
		const parts = [DREAM_FOLDER, "backups", stamp, ...path.split("/")];
		await this.#makeFolder(parts.slice(0, -1), context);
		unwrap(await this.#env.writeFile(await this.#join(parts, context), text, context));
	}

	/** The text of the note at `path` as backup `stamp` has it; none when the backup is gone. */
	async backedUp(path: string, stamp: string, context: Context): Promise<string | undefined> {
		const file = await this.#join([DREAM_FOLDER, "backups", stamp, ...path.split("/")], context);
		const read = await this.#env.readTextFile(file, context);
		if (!read.ok && isMissing(read.error)) return undefined;
		return unwrap(read);
	}

	/** Removes the note at `path` while it is still at revision `expected`. Back it up first. */
	async remove(path: string, expected: string, context: Context): Promise<void> {
		const target = await this.#join(path.split("/"), context);
		await this.#expect(path, target, expected, context);
		unwrap(await this.#env.remove(target, undefined, context));
	}

	/** Drops all but the newest backups. */
	async trimBackups(context: Context): Promise<void> {
		const folder = [DREAM_FOLDER, "backups"];
		const listed = await this.#env.listDir(await this.#join(folder, context), context);
		if (!listed.ok) return;
		// Only folders Dream named itself.
		const stamps = listed.value
			.filter(({ kind, name }) => kind === "directory" && /^\d{8}T\d{6}Z(?:-\w+)?$/.test(name))
			.map(({ name }) => name)
			.toSorted();
		for (const stamp of stamps.slice(0, -KEPT_BACKUPS)) {
			await this.#env.remove(
				await this.#join([...folder, stamp], context),
				{ recursive: true, force: true },
				context,
			);
		}
	}

	async #expect(path: string, target: string, expected: string | null, context: Context): Promise<void> {
		if (expected === null) {
			// Anything there counts, also a link or a folder.
			const there = await this.#env.fileInfo(target, context);
			if (there.ok) throw new NoteChanged(`${path} is there already`);
			if (!isMissing(there.error)) throw there.error;
			return;
		}
		if ((await this.read(path, context))?.revision !== expected) throw new NoteChanged(`${path} changed meanwhile`);
	}

	/** Makes the folder at `parts`, refusing one that a link leads out of the notes. */
	async #makeFolder(parts: readonly string[], context: Context): Promise<void> {
		for (let depth = 1; depth <= parts.length; depth++) {
			const folder = await this.#join(parts.slice(0, depth), context);
			const info = await this.#env.fileInfo(folder, context);
			if (info.ok) {
				if (info.value.kind !== "directory")
					throw new PathBlocked(`${parts.slice(0, depth).join("/")} is not a folder`);
			} else if (isMissing(info.error)) {
				unwrap(await this.#env.createDir(folder, { recursive: true }, context));
			} else throw info.error;
		}
	}

	/** The real path of the note at `path`; none when it is missing, a link, or anywhere but at its place. */
	async #realPath(path: string, context: Context): Promise<string | undefined> {
		const full = await this.#join(path.split("/"), context);
		const real = await this.#env.canonicalPath(full, context);
		if (!real.ok) {
			if (isMissing(real.error)) return undefined;
			throw real.error;
		}
		if (!real.value.startsWith(this.#root)) return undefined;
		const rest = real.value.slice(this.#root.length).replaceAll("\\", "/").replace(/^\//, "");
		// Case may differ on a machine that ignores it.
		return rest.normalize("NFC").toLowerCase() === path.normalize("NFC").toLowerCase() ? real.value : undefined;
	}

	async #join(parts: readonly string[], context: Context): Promise<string> {
		return unwrap(await this.#env.joinPath([this.#root, ...parts], context));
	}
}

type Answer<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: Error };

function unwrap<T>(result: Answer<T>): T {
	if (!result.ok) throw result.error;
	return result.value;
}

function isMissing(error: Error): boolean {
	const code = (error as { readonly code?: unknown }).code;
	return code === "not_found" || code === "not_directory";
}
