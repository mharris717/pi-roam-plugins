// The image engine: files to frames and back, all in WebAssembly and JavaScript, so a call gives the same bytes on
// every host and needs no ImageMagick there. `@imagemagick/magick-wasm` reads and writes the raster formats and
// resizes, `@resvg/resvg-wasm` draws SVG with the bundled DejaVu fonts (never the host's), and `gifenc` writes GIFs.
//
// A file is read by what its bytes say it is, never by its name, and only in the formats below: ImageMagick's other
// readers never see it. Every size is checked from the header before anything is decoded.
import { readFile } from "node:fs/promises";
import {
	ColorSpace,
	FilterType,
	type IMagickImage,
	initializeImageMagick,
	MagickFormat,
	MagickGeometry,
	MagickImage,
	MagickImageCollection,
	MagickImageInfo,
	MagickReadSettings,
	Percentage,
} from "@imagemagick/magick-wasm";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { applyPalette, GIFEncoder, quantize } from "gifenc/dist/gifenc.esm.js";
import { type Frame, flattened, hasAlpha, type Rgba } from "./frame.ts";
import { type InputFormat, MAX_BYTES, MAX_FRAMES, MAX_PIXELS, MAX_SIDE, type OutputFormat } from "./limits.ts";
import { ImageRefusal } from "./refusal.ts";
import { settledSvg } from "./svg-values.ts";
import { bundledFamilies } from "./text.ts";

/** A decoded image: its frames (one unless animated), all of one size, and its colour profile when it carries one. */
export type Picture = {
	readonly format: InputFormat;
	readonly frames: readonly Frame[];
	readonly icc?: Uint8Array;
	/** How often an animation plays, 0 forever. */
	readonly loop?: number;
};

/** How large an SVG is drawn: its own size, or the given side(s), its shape kept. */
export type SvgSize = { readonly width?: number; readonly height?: number };

/** A filter over a pixel's neighbours. */
export type Filter =
	| { readonly kind: "blur" | "sharpen"; readonly sigma: number }
	| { readonly kind: "median"; readonly radius: number }
	| { readonly kind: "clahe"; readonly tiles: number };

/** The files the engine loads, by the package and path they ship at. */
const FILES = {
	magick: "@imagemagick/magick-wasm/magick.wasm",
	resvg: "@resvg/resvg-wasm/index_bg.wasm",
} as const;

/** The bundled fonts: DejaVu's three families, each regular, bold, slanted and both. */
const FONTS = [
	"DejaVuSans",
	"DejaVuSans-Bold",
	"DejaVuSans-Oblique",
	"DejaVuSans-BoldOblique",
	"DejaVuSerif",
	"DejaVuSerif-Bold",
	"DejaVuSerif-Italic",
	"DejaVuSerif-BoldItalic",
	"DejaVuSansMono",
	"DejaVuSansMono-Bold",
	"DejaVuSansMono-Oblique",
	"DejaVuSansMono-BoldOblique",
].map((face) => `dejavu-fonts-ttf/ttf/${face}.ttf`);

/** Finds the file a package path names on this host (`createRequire(...).resolve`). */
export type ResolveFile = (path: string) => string;

/** The image engine: each WebAssembly module loads at the first call that needs it and stays for the process. */
export class ImageEngine {
	readonly #resolve: ResolveFile;
	#magick: Promise<void> | undefined;
	#fonts: Promise<Uint8Array[]> | undefined;

	constructor(resolve: ResolveFile) {
		this.#resolve = resolve;
	}

	/** Reads `bytes`, the file `name` (for what a refusal says). An SVG is drawn at `svg`'s size. */
	async decode(bytes: Uint8Array, name: string, svg: SvgSize = {}): Promise<Picture> {
		if (bytes.length > MAX_BYTES) throw new ImageRefusal(`${name} is over the ${MAX_BYTES / 1024 / 1024} MiB limit`);
		const format = formatOf(bytes);
		if (format === undefined) throw new ImageRefusal(`${name} is no JPEG, PNG, WebP, GIF, AVIF or SVG image`);
		if (format === "svg") return { format, frames: [await this.#drawn(bytes, name, svg)] };
		await this.#ready();
		return reading(name, () => decodedRaster(bytes, format, name));
	}

	/** `frame` scaled to exactly `width` by `height` (Lanczos down, Mitchell up). */
	async resized(frame: Frame, width: number, height: number): Promise<Frame> {
		checkSize(width, height, 1, "the resized image");
		if (width === frame.width && height === frame.height) return frame;
		await this.#ready();
		const image = imageOf(frame);
		try {
			const geometry = new MagickGeometry(width, height);
			geometry.ignoreAspectRatio = true;
			const smaller = width * height < frame.width * frame.height;
			image.resize(geometry, smaller ? FilterType.Lanczos : FilterType.Mitchell);
			return { width, height, rgba: pixelsOf(image), delayMs: frame.delayMs };
		} finally {
			image.dispose();
		}
	}

	/** `frame` through one of ImageMagick's filters, its size and delay kept. */
	async filtered(frame: Frame, filter: Filter): Promise<Frame> {
		await this.#ready();
		const image = imageOf(frame);
		try {
			switch (filter.kind) {
				case "blur":
					image.gaussianBlur(0, filter.sigma);
					break;
				case "sharpen":
					image.sharpen(0, filter.sigma);
					break;
				case "median":
					// Its "radius" is the window's whole width.
					image.medianFilter(filter.radius * 2 + 1);
					break;
				case "clahe":
					// Tiles as shares of each side, so a small picture has as many.
					image.clahe(new Percentage(100 / filter.tiles), new Percentage(100 / filter.tiles), 128, 3);
					break;
			}
			return { ...frame, rgba: pixelsOf(image) };
		} finally {
			image.dispose();
		}
	}

	/**
	 * `picture`'s frames as a file of `format`. A GIF holds every frame; the others hold one, so the caller passes one.
	 * `background` fills transparency where the format has none (JPEG). Written without metadata but the colour profile.
	 */
	async encode(
		picture: Pick<Picture, "frames" | "icc">,
		format: OutputFormat,
		options: { readonly quality?: number; readonly background: Rgba; readonly loop?: number },
	): Promise<Uint8Array> {
		if (format === "gif") return encodedGif(picture.frames, options.loop ?? 0);
		await this.#ready();
		const [first] = picture.frames;
		if (first === undefined) throw new ImageRefusal("there is no frame to write");
		const image = imageOf(format === "jpeg" && hasAlpha(first) ? flattened(first, options.background) : first);
		try {
			if (picture.icc !== undefined) image.setProfile("icc", picture.icc);
			if (options.quality !== undefined && format !== "png") image.quality = options.quality;
			// Lossless formats take no quality; WebP and AVIF at 100 are written lossless, as people expect of it.
			if (format === "webp") image.settings.setDefine(MagickFormat.WebP, "lossless", options.quality === 100);
			return image.write(MAGICK_FORMATS[format], (data) => data.slice());
		} catch (error) {
			throw new ImageRefusal(
				`the ${format} can't be written: ${error instanceof Error ? error.message : String(error)}`,
			);
		} finally {
			image.dispose();
		}
	}

	/** An SVG drawn with the bundled fonts alone; a picture it links to is not loaded. */
	async #drawn(bytes: Uint8Array, name: string, { width, height }: SvgSize): Promise<Frame> {
		const fontBuffers = await this.#svgReady();
		return reading(name, () => {
			const fitTo =
				width !== undefined
					? ({ mode: "width", value: width } as const)
					: height !== undefined
						? ({ mode: "height", value: height } as const)
						: ({ mode: "original" } as const);
			// resvg's WebAssembly build takes a default family but no serif or monospace one: those are named in the SVG.
			const drawing = new Resvg(bundledFamilies(settledSvg(new TextDecoder().decode(bytes))), {
				fitTo,
				font: { fontBuffers, defaultFontFamily: "DejaVu Sans" },
			});
			try {
				const scale =
					width !== undefined ? width / drawing.width : height !== undefined ? height / drawing.height : 1;
				checkSize(Math.ceil(drawing.width * scale), Math.ceil(drawing.height * scale), 1, name);
				const drawn = drawing.render();
				try {
					return { width: drawn.width, height: drawn.height, rgba: straight(drawn.pixels), delayMs: 0 };
				} finally {
					drawn.free();
				}
			} finally {
				drawing.free();
			}
		});
	}

	#ready(): Promise<void> {
		this.#magick ??= this.#load(FILES.magick).then(initializeImageMagick);
		this.#magick.catch(() => {
			this.#magick = undefined;
		});
		return this.#magick;
	}

	#svgReady(): Promise<Uint8Array[]> {
		this.#fonts ??= (async () => {
			await resvgStarted(() => this.#load(FILES.resvg));
			return Promise.all(FONTS.map((file) => this.#load(file)));
		})();
		this.#fonts.catch(() => {
			this.#fonts = undefined;
		});
		return this.#fonts;
	}

	async #load(file: string): Promise<Uint8Array<ArrayBuffer>> {
		return new Uint8Array(await readFile(this.#resolve(file)));
	}
}

/** resvg starts once per process: a second start is refused, so every engine shares the first. */
let resvg: Promise<void> | undefined;
function resvgStarted(load: () => Promise<Uint8Array<ArrayBuffer>>): Promise<void> {
	resvg ??= load().then(initWasm);
	resvg.catch(() => {
		resvg = undefined;
	});
	return resvg;
}

const MAGICK_FORMATS = {
	png: MagickFormat.Png,
	jpeg: MagickFormat.Jpeg,
	webp: MagickFormat.WebP,
	gif: MagickFormat.Gif,
	avif: MagickFormat.Avif,
} as const satisfies Record<OutputFormat, MagickFormat>;

/** The format `bytes` start as, by their signature; `undefined` for any other file. */
export function formatOf(bytes: Uint8Array): InputFormat | undefined {
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
	if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "png";
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
	if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "gif";
	if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
	if (ascii(4, 8) === "ftyp" && /avif|avis/.test(ascii(8, 40))) return "avif";
	const start = new TextDecoder().decode(bytes.subarray(0, 4096));
	return /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>\s*)*<svg[\s>]/i.test(
		start,
	)
		? "svg"
		: undefined;
}

/** Refuses a picture past the engine's limits. */
export function checkSize(width: number, height: number, frames: number, name: string): void {
	if (width < 1 || height < 1) throw new ImageRefusal(`${name} would have no pixels`);
	if (width > MAX_SIDE || height > MAX_SIDE) {
		throw new ImageRefusal(`${name} is ${width}x${height}: a side is at most ${MAX_SIDE} pixels`);
	}
	if (frames > MAX_FRAMES) throw new ImageRefusal(`${name} has ${frames} frames: at most ${MAX_FRAMES}`);
	if (width * height * frames > MAX_PIXELS) {
		throw new ImageRefusal(
			`${name} is over ${MAX_PIXELS / 1_000_000} megapixels${frames > 1 ? " over its frames" : ""}`,
		);
	}
}

/** `read`'s answer; what the decoder throws as a refusal naming the file. */
function reading<T>(name: string, read: () => T): T {
	try {
		return read();
	} catch (error) {
		if (error instanceof ImageRefusal) throw error;
		throw new ImageRefusal(`${name} can't be read: ${error instanceof Error ? error.message : String(error)}`);
	}
}

/** A raster file's frames, turned as its orientation says. */
function decodedRaster(bytes: Uint8Array, format: OutputFormat, name: string): Picture {
	const settings = new MagickReadSettings({ format: MAGICK_FORMATS[format] });
	const info = MagickImageInfo.create(bytes, settings);
	checkSize(info.width, info.height, 1, name);
	if (format === "gif" || format === "webp") checkSize(info.width, info.height, framesIn(bytes, format), name);
	const images = MagickImageCollection.create();
	try {
		if (format === "avif") {
			// A sequence's frames are counted from its header alone.
			images.ping(bytes, settings);
			checkSize(info.width, info.height, images.length, name);
		}
		images.read(bytes, settings);
		if (images.length > 1) images.coalesce();
		// Copied at once: `data` is a view into the image's own memory, which turning it or reading its pixels frees.
		const icc = images[0]?.colorSpace === ColorSpace.CMYK ? undefined : images[0]?.getProfile("icc")?.data.slice();
		// How often it plays, 0 forever.
		const loop = images[0]?.animationIterations ?? 0;
		const frames = images.map((image) => {
			if (image.colorSpace !== ColorSpace.sRGB) image.colorSpace = ColorSpace.sRGB;
			image.autoOrient();
			const ticks = image.animationTicksPerSecond || 100;
			return {
				width: image.width,
				height: image.height,
				rgba: pixelsOf(image),
				delayMs: Math.round((image.animationDelay * 1000) / ticks),
			};
		});
		return {
			format,
			frames,
			...(icc === undefined ? {} : { icc }),
			...(frames.length === 1 ? {} : { loop }),
		};
	} finally {
		images.dispose();
	}
}

/** How many frames a GIF or WebP file holds, counted from its blocks without decoding any. */
export function framesIn(bytes: Uint8Array, format: "gif" | "webp"): number {
	return format === "gif" ? gifFrames(bytes) : webpFrames(bytes);
}

function gifFrames(bytes: Uint8Array): number {
	const table = (flags: number) => ((flags & 0x80) === 0 ? 0 : 3 * 2 ** ((flags & 7) + 1));
	const skipBlocks = (from: number) => {
		let at = from;
		while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1;
		return at + 1;
	};
	let at = 13 + table(bytes[10] ?? 0);
	let frames = 0;
	while (at < bytes.length) {
		if (bytes[at] === 0x21) at = skipBlocks(at + 2);
		else if (bytes[at] === 0x2c) {
			frames += 1;
			at = skipBlocks(at + 10 + table(bytes[at + 9] ?? 0) + 1);
		} else break;
	}
	return Math.max(1, frames);
}

function webpFrames(bytes: Uint8Array): number {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let frames = 0;
	for (let at = 12; at + 8 <= bytes.length; ) {
		if (String.fromCharCode(...bytes.subarray(at, at + 4)) === "ANMF") frames += 1;
		const size = view.getUint32(at + 4, true);
		at += 8 + size + (size % 2);
	}
	return Math.max(1, frames);
}

/** `frame` as an ImageMagick image, for the caller to dispose. */
function imageOf(frame: Frame): IMagickImage {
	return MagickImage.create(
		frame.rgba,
		new MagickReadSettings({ format: MagickFormat.Rgba, width: frame.width, height: frame.height, depth: 8 }),
	);
}

/** `image`'s pixels as straight RGBA. */
function pixelsOf(image: IMagickImage): Uint8Array {
	const pixels = image.getPixels((all) => all.toByteArray(0, 0, image.width, image.height, "RGBA"));
	if (pixels === null) throw new ImageRefusal("the image's pixels can't be read");
	// Its own copy: the answer may lie in the module's memory, which the next call reuses.
	return pixels.slice();
}

/** resvg's premultiplied pixels as straight alpha. */
function straight(pixels: Uint8Array): Uint8Array {
	const rgba = pixels.slice();
	for (let at = 0; at < rgba.length; at += 4) {
		const alpha = rgba[at + 3]!;
		if (alpha === 0 || alpha === 255) continue;
		for (let c = 0; c < 3; c++) rgba[at + c] = Math.min(255, Math.round((rgba[at + c]! * 255) / alpha));
	}
	return rgba;
}

/** The delay of a frame that names none, in milliseconds. */
export const DEFAULT_DELAY_MS = 100;

/** An animated (or single) GIF: a palette per frame, pixels under half opacity transparent. */
function encodedGif(frames: readonly Frame[], loop: number): Uint8Array {
	const encoder = GIFEncoder();
	const holes = frames.map(hasAlpha);
	for (const [index, frame] of frames.entries()) {
		const clear = holes[index]!;
		const format = clear ? "rgba4444" : "rgb565";
		const rgba = clear ? oneBitAlpha(frame.rgba) : frame.rgba;
		const palette = quantize(rgba, 256, { format, ...(clear ? { oneBitAlpha: true } : {}) });
		const transparentIndex = clear ? palette.findIndex((color) => color[3] === 0) : -1;
		encoder.writeFrame(applyPalette(rgba, palette, format), frame.width, frame.height, {
			palette,
			delay: frame.delayMs || DEFAULT_DELAY_MS,
			// gifenc: -1 plays once, 0 forever, else the repeats after the first play.
			...(index === 0 ? { repeat: loop === 0 ? 0 : loop === 1 ? -1 : loop - 1 } : {}),
			...(transparentIndex < 0 ? {} : { transparent: true, transparentIndex }),
			// Each frame is whole: cleared before a next one with holes, so it doesn't show through them.
			dispose: holes[(index + 1) % frames.length] ? 2 : 1,
		});
	}
	encoder.finish();
	return encoder.bytes();
}

/** `rgba` with every pixel fully opaque or fully clear, a GIF's only two. */
function oneBitAlpha(rgba: Uint8Array): Uint8Array {
	const pixels = rgba.slice();
	for (let at = 0; at < pixels.length; at += 4) {
		if (pixels[at + 3]! >= 128) pixels[at + 3] = 255;
		else pixels.fill(0, at, at + 4);
	}
	return pixels;
}
