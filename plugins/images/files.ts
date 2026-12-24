// The tools' files on the machine the conversation works on, through the call's environment: relative paths from its
// folder, as the coding tools take them. A file is written beside its target and renamed onto it, so a stopped call
// leaves the old file whole; a file already there is replaced only when the call says so.
import { randomBytes } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context, parentPath } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MAX_BYTES, OUTPUT_FORMATS, type OutputFormat } from "./limits.ts";
import { ImageRefusal } from "./refusal.ts";

type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: Error };

/** `result`'s value, or the machine's reason as the refusal. */
function must<T>(result: Read<T>, what: string): T {
	if (result.ok) return result.value;
	throw new ImageRefusal(`${what}: ${result.error.message}`);
}

/** The bytes of file `path`, its size checked before it is read. */
export async function readImage(env: ExecutionEnv, path: string, context: Context): Promise<Uint8Array> {
	const full = must(await env.absolutePath(path, context), path);
	// Links followed: the size is the file's own.
	const real = must(await env.canonicalPath(full, context), path);
	const info = must(await env.fileInfo(real, context), path);
	if (info.kind !== "file") throw new ImageRefusal(`${path} is no file`);
	if (info.size > MAX_BYTES) throw new ImageRefusal(`${path} is over the ${MAX_BYTES / 1024 / 1024} MiB limit`);
	return must(await env.readBinaryFile(real, context), path);
}

/** Where a call writes: the full path, the format and whether a file there may be replaced. */
export type Target = { readonly path: string; readonly format: OutputFormat; readonly overwrite: boolean };

/**
 * The target `output` names, its format `format` or by its extension; refused when a file is there and `overwrite` is
 * not true. Checked before any work, so a refused call costs nothing.
 */
export async function targetAt(
	env: ExecutionEnv,
	output: string,
	{ format, overwrite = false }: { readonly format?: OutputFormat; readonly overwrite?: boolean },
	context: Context,
): Promise<Target> {
	const path = must(await env.absolutePath(output, context), output);
	const target = { path, format: formatFor(output, format), overwrite };
	await free(env, target, context);
	return target;
}

/** Refuses `target` when something is there that the call may not replace. */
async function free(env: ExecutionEnv, { path, overwrite }: Target, context: Context): Promise<void> {
	const there = await env.fileInfo(path, context);
	if (!there.ok) {
		if (there.error.code === "not_found") return;
		throw new ImageRefusal(`${path}: ${there.error.message}`);
	}
	if (there.value.kind === "directory") throw new ImageRefusal(`${path} is a folder`);
	if (!overwrite) {
		throw new ImageRefusal(`${path} already exists: write to another path, or pass overwrite: true to replace it`);
	}
}

/** The format `output` is written in: its extension's, or `asked` where that names none. */
function formatFor(output: string, asked: OutputFormat | undefined): OutputFormat {
	const extension = /\.([a-z0-9]+)$/i.exec(output)?.[1]?.toLowerCase();
	const format = extension === "jpg" ? "jpeg" : extension;
	const known = OUTPUT_FORMATS.find((one) => one === format);
	if (known !== undefined && asked !== undefined && known !== asked) {
		throw new ImageRefusal(`${output} is named as ${known} and format says ${asked}: make them agree`);
	}
	const chosen = asked ?? known;
	if (chosen !== undefined) return chosen;
	throw new ImageRefusal(
		extension === "svg"
			? "SVG is read, never written: write PNG, JPEG, WebP, GIF or AVIF"
			: `${output} names no image format: end it in .png, .jpg, .webp, .gif or .avif, or pass format`,
	);
}

/** Writes `bytes` to `target`, whole or not at all; its folder is made when missing. */
export async function writeImage(
	env: ExecutionEnv,
	target: Target,
	bytes: Uint8Array,
	context: Context,
): Promise<void> {
	const { path } = target;
	const folder = must(await env.canonicalPath(await parentMade(env, path, context), context), path);
	const temp = must(await env.joinPath([folder, `.images-${randomBytes(6).toString("hex")}.tmp`], context), path);
	try {
		must(await env.writeFile(temp, bytes, context), path);
		// Again right before the rename: a file made there meanwhile is not replaced either.
		await free(env, target, context);
		must(await env.renameFile(temp, path, context), path);
	} catch (error) {
		// Past the call's own end: a stopped call still removes what it wrote.
		await env.remove(temp, { force: true }, BACKGROUND_CONTEXT);
		throw error;
	}
}

/** The folder `path` lies in, made when missing. */
async function parentMade(env: ExecutionEnv, path: string, context: Context): Promise<string> {
	const folder = parentPath(path);
	if (folder === undefined) throw new ImageRefusal(`${path} names no file`);
	must(await env.createDir(folder, { recursive: true }, context), path);
	return folder;
}
