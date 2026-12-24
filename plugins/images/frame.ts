// Pixels as every step passes them on: straight-alpha RGBA, one buffer per frame. The steps here are plain integer
// arithmetic, so the same input gives the same bytes on every host.
import { ImageRefusal } from "./refusal.ts";

/** One picture: `rgba` is `width * height * 4` bytes, straight alpha; `delayMs` how long an animation shows it. */
export type Frame = {
	readonly width: number;
	readonly height: number;
	readonly rgba: Uint8Array;
	readonly delayMs: number;
};

/** An opaque or translucent colour, each channel 0 to 255. */
export type Rgba = readonly [number, number, number, number];

/** A rectangle in whole pixels. */
export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `white`, `black` or `transparent` as its channels. */
export function parseColor(text: string): Rgba {
	const named = NAMED.get(text.toLowerCase());
	if (named !== undefined) return named;
	const short = /^#([0-9a-f]{3,4})$/i.exec(text)?.[1];
	const hex =
		short === undefined ? /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text)?.[1] : [...short].map((c) => c + c).join("");
	if (hex === undefined) {
		throw new ImageRefusal(`"${text}" is not a colour: use #rgb, #rrggbb, #rrggbbaa, white, black or transparent`);
	}
	const at = (index: number) => Number.parseInt(hex.slice(index, index + 2), 16);
	return [at(0), at(2), at(4), hex.length === 8 ? at(6) : 255];
}

const NAMED: ReadonlyMap<string, Rgba> = new Map([
	["white", [255, 255, 255, 255]],
	["black", [0, 0, 0, 255]],
	["transparent", [0, 0, 0, 0]],
]);

/** A frame of one colour. */
export function solid(width: number, height: number, color: Rgba): Frame {
	const rgba = new Uint8Array(width * height * 4);
	for (let at = 0; at < rgba.length; at += 4) rgba.set(color, at);
	return { width, height, rgba, delayMs: 0 };
}

/** `box` of `frame`; refused when it reaches outside. */
export function cropped(frame: Frame, { x, y, width, height }: Box): Frame {
	if (x + width > frame.width || y + height > frame.height) {
		throw new ImageRefusal(
			`the crop ${width}x${height} at ${x},${y} reaches outside the ${frame.width}x${frame.height} image`,
		);
	}
	const rgba = new Uint8Array(width * height * 4);
	for (let row = 0; row < height; row++) {
		const from = ((y + row) * frame.width + x) * 4;
		rgba.set(frame.rgba.subarray(from, from + width * 4), row * width * 4);
	}
	return { ...frame, width, height, rgba };
}

/** `frame` turned clockwise by a quarter, a half or three quarters. */
export function rotated(frame: Frame, degrees: 90 | 180 | 270): Frame {
	const turned = degrees !== 180;
	const width = turned ? frame.height : frame.width;
	const height = turned ? frame.width : frame.height;
	return moved(frame, width, height, (x, y) =>
		degrees === 90
			? [y, frame.height - 1 - x]
			: degrees === 180
				? [frame.width - 1 - x, frame.height - 1 - y]
				: [frame.width - 1 - y, x],
	);
}

/** `frame` mirrored left to right (`horizontal`) or top to bottom (`vertical`). */
export function flipped(frame: Frame, axis: "horizontal" | "vertical"): Frame {
	return moved(frame, frame.width, frame.height, (x, y) =>
		axis === "horizontal" ? [frame.width - 1 - x, y] : [x, frame.height - 1 - y],
	);
}

/** A `width` by `height` frame whose pixel at (x, y) is `frame`'s at `from(x, y)`. */
function moved(
	frame: Frame,
	width: number,
	height: number,
	from: (x: number, y: number) => readonly [number, number],
): Frame {
	const source = new Uint32Array(frame.rgba.slice().buffer);
	const target = new Uint32Array(width * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const [fromX, fromY] = from(x, y);
			target[y * width + x] = source[fromY * frame.width + fromX]!;
		}
	}
	return { ...frame, width, height, rgba: new Uint8Array(target.buffer) };
}

/** `over` drawn on `under` with its top left at (`left`, `top`), its alpha scaled by `opacity` (source over). */
export function composited(under: Frame, over: Frame, left: number, top: number, opacity: number): Frame {
	const rgba = under.rgba.slice();
	const fromX = Math.max(0, -left);
	const toX = Math.min(over.width, under.width - left);
	const toY = Math.min(over.height, under.height - top);
	for (let y = Math.max(0, -top); y < toY; y++) {
		for (let x = fromX; x < toX; x++) {
			const o = (y * over.width + x) * 4;
			const u = ((y + top) * under.width + x + left) * 4;
			const alpha = Math.round(over.rgba[o + 3]! * opacity);
			if (alpha === 0) continue;
			const below = rgba[u + 3]!;
			// Both alphas over 255 * 255, so the sum stays whole.
			const kept = below * (255 - alpha);
			const sum = alpha * 255 + kept;
			for (let c = 0; c < 3; c++) {
				rgba[u + c] = Math.round((over.rgba[o + c]! * alpha * 255 + rgba[u + c]! * kept) / sum);
			}
			rgba[u + 3] = Math.round(sum / 255);
		}
	}
	return { ...under, rgba };
}

/** `frame` over an opaque `color`: no transparency left. */
export function flattened(frame: Frame, [red, green, blue]: Rgba): Frame {
	return {
		...composited(solid(frame.width, frame.height, [red, green, blue, 255]), frame, 0, 0, 1),
		delayMs: frame.delayMs,
	};
}

/** How white each pixel of `mask` is, 0 to 255: its luminance, a transparent pixel counting as black. */
export function whiteness(mask: Frame): Uint8Array {
	const values = new Uint8Array(mask.width * mask.height);
	for (let at = 0; at < values.length; at++) {
		const p = at * 4;
		const luminance = (mask.rgba[p]! * 299 + mask.rgba[p + 1]! * 587 + mask.rgba[p + 2]! * 114) / 1000;
		values[at] = Math.round((luminance * mask.rgba[p + 3]!) / 255);
	}
	return values;
}

/** `frame` with its alpha scaled by `mask`'s whiteness (black hides, white keeps; `invert` the other way round). */
export function masked(frame: Frame, mask: Frame, invert: boolean): Frame {
	if (mask.width !== frame.width || mask.height !== frame.height) {
		throw new ImageRefusal(
			`the mask is ${mask.width}x${mask.height} and the image ${frame.width}x${frame.height}: they must be the same size`,
		);
	}
	const white = whiteness(mask);
	const rgba = frame.rgba.slice();
	for (let at = 0; at < white.length; at++) {
		const keep = invert ? 255 - white[at]! : white[at]!;
		rgba[at * 4 + 3] = Math.round((rgba[at * 4 + 3]! * keep) / 255);
	}
	return { ...frame, rgba };
}

/** Whether any pixel of `frame` is not fully opaque. */
export function hasAlpha(frame: Frame): boolean {
	for (let at = 3; at < frame.rgba.length; at += 4) if (frame.rgba[at] !== 255) return true;
	return false;
}
