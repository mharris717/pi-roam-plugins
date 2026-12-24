// A machine's image files as the page shows them: the bytes through a single-use download address, a blob URL while a
// part shows it. Thumbnails are drawn small once and the file's bytes let go, so a folder of photos stays light.
import { type Context, reportError, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Files, FolderEntry } from "@earendil-works/pi-roam/v1/files";
import { type PlainAccess, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";

export type FilesAccess = PlainAccess<typeof Files>;

/** An image file as the pane names it: `modified` tells a file written again from the one before. */
export type ImageFile = Pick<FolderEntry, "name" | "path" | "size" | "modified">;

/** A picture ready to show: its blob URL and its own size in pixels. */
export type Loaded = { readonly url: string; readonly width: number; readonly height: number };

/** The largest file the pane loads. */
export const PREVIEW_MAX = 64 * 1024 * 1024;

const TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	avif: "image/avif",
	svg: "image/svg+xml",
};

/** File `path`'s bytes, typed by its name (an SVG draws only when typed so). */
async function bytesOf(files: FilesAccess, path: string, ctx: Context): Promise<Blob> {
	const { url } = await files.download({ path, lasts: "once" }, ctx);
	const response = await fetch(url, { signal: ctx.abortSignal });
	if (!response.ok) throw new Error(`images: the download of ${path} answered ${response.status}`);
	const type = TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "";
	return new Blob([await response.arrayBuffer()], { type });
}

/** `url` decoded: the image element, its size known. */
async function decoded(url: string): Promise<HTMLImageElement> {
	const image = new Image();
	image.src = url;
	await image.decode();
	return image;
}

/** A file's picture at its own size. */
async function whole(files: FilesAccess, file: ImageFile, ctx: Context): Promise<Loaded> {
	const url = URL.createObjectURL(await bytesOf(files, file.path, ctx));
	try {
		const { naturalWidth, naturalHeight } = await decoded(url);
		// An SVG that names no size decodes with none: the size browsers give it.
		return { url, width: naturalWidth || 300, height: naturalHeight || 150 };
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
}

/** The longest side of a thumbnail, for a sharp one on a dense screen. */
const THUMB_SIDE = 360;

/** What `canvas` shows, `undefined` where the browser won't say: an SVG with HTML in it (draw.io's labels) taints it. */
async function blobOf(canvas: HTMLCanvasElement): Promise<Blob | undefined> {
	try {
		return (await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.85))) ?? undefined;
	} catch (error) {
		if (error instanceof DOMException && error.name === "SecurityError") return undefined;
		throw error;
	}
}

/** A file's picture drawn small, or whole where it can't be. */
async function thumbnail(files: FilesAccess, file: ImageFile, ctx: Context): Promise<Loaded> {
	const full = await whole(files, file, ctx);
	const scale = THUMB_SIDE / Math.max(full.width, full.height);
	if (scale >= 1) return full;
	try {
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(full.width * scale));
		canvas.height = Math.max(1, Math.round(full.height * scale));
		canvas.getContext("2d")!.drawImage(await decoded(full.url), 0, 0, canvas.width, canvas.height);
		const small = await blobOf(canvas);
		if (small === undefined) return full;
		URL.revokeObjectURL(full.url);
		return { ...full, url: URL.createObjectURL(small) };
	} catch (error) {
		URL.revokeObjectURL(full.url);
		throw error;
	}
}

/** At most this many thumbnails load at once; the rest wait their turn. */
const AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
	if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
	else running += 1;
	try {
		signal.throwIfAborted();
		return await work();
	} finally {
		// The slot goes to the next one waiting, or back.
		const next = waiting.shift();
		if (next === undefined) running -= 1;
		else next();
	}
}

/** What a part shows of a file: loading, its picture, or that it can't be shown. */
export type Picture =
	| { readonly kind: "loading" }
	| { readonly kind: "failed" }
	| ({ readonly kind: "ready" } & Loaded);

const LOADING = { kind: "loading" } as const;

/** `file`'s picture while the caller shows it (`undefined`: nothing asked yet), small or at its own size. */
export function usePicture(files: FilesAccess, file: ImageFile | undefined, size: "thumbnail" | "whole"): Picture {
	const action = useAction();
	const [shown, setShown] = useState<{ readonly key: string; readonly picture: Picture }>();
	const ask = useEffectEvent(action.overlap);
	const path = file?.path;
	const key = file === undefined ? undefined : `${file.path}\n${file.modified}\n${file.size}`;
	const load = useEffectEvent((ctx: Context, signal: AbortSignal) =>
		size === "whole" ? whole(files, file!, ctx) : inTurn(signal, () => thumbnail(files, file!, ctx)),
	);
	useEffect(() => {
		if (key === undefined) return;
		const aborted = new AbortController();
		let url: string | undefined;
		void ask(async (ctx) => {
			try {
				return await load(withAbortSignal(aborted.signal, ctx), aborted.signal);
			} catch (error) {
				// A file that is no image after all is the person's own, no fault to report.
				const broken = error instanceof DOMException && error.name === "EncodingError";
				if (!broken && !aborted.signal.aborted) reportError(`images: ${path} could not be shown`, error);
				return undefined;
			}
		}).then((result) => {
			const loaded = result.kind === "done" ? result.value : undefined;
			if (aborted.signal.aborted) {
				if (loaded !== undefined) URL.revokeObjectURL(loaded.url);
				return;
			}
			url = loaded?.url;
			setShown({ key, picture: loaded === undefined ? { kind: "failed" } : { kind: "ready", ...loaded } });
		});
		return () => {
			aborted.abort();
			if (url !== undefined) URL.revokeObjectURL(url);
		};
	}, [key, path]);
	return shown?.key === key && shown !== undefined ? shown.picture : LOADING;
}
