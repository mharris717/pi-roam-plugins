// The part of a picture an inpaint works on: the box around what the mask marks, with room around it so the model sees
// what it must match, in a shape image models make; and the model's answer laid back through the mask, so a pixel the
// mask leaves black keeps its exact value.
import type { Box, Frame } from "./frame.ts";
import { ImageRefusal } from "./refusal.ts";

/** A mask value from which a pixel counts as marked. */
const MARKED = 8;

/** The shapes image models are asked for, by their `aspectRatio`. */
export const ASPECTS: readonly (readonly [string, number])[] = [
	["1:1", 1],
	["4:3", 4 / 3],
	["3:4", 3 / 4],
	["3:2", 3 / 2],
	["2:3", 2 / 3],
	["16:9", 16 / 9],
	["9:16", 9 / 16],
];

/** The box around the marked pixels of a `width` wide mask; refused when none is marked. */
export function markedBox(white: Uint8Array, width: number): Box {
	const height = white.length / width;
	let [left, top, right, bottom] = [width, height, -1, -1];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (white[y * width + x]! < MARKED) continue;
			left = Math.min(left, x);
			right = Math.max(right, x);
			top = Math.min(top, y);
			bottom = y;
		}
	}
	if (right < 0) throw new ImageRefusal("the mask marks nothing: paint what should change in white on black");
	return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** The region a model is given: a box inside the image, and the shape to ask for. */
export type Region = Box & { readonly aspect: string };

/**
 * `marked` with `padding` pixels of context on each side, grown to the nearest shape of `ASPECTS` that fits inside the
 * `width` by `height` image; where none fits, the padded box as it is, with the nearest shape's name.
 */
export function regionAround(marked: Box, padding: number, width: number, height: number): Region {
	const left = Math.max(0, marked.x - padding);
	const top = Math.max(0, marked.y - padding);
	const padded = {
		x: left,
		y: top,
		width: Math.min(width, marked.x + marked.width + padding) - left,
		height: Math.min(height, marked.y + marked.height + padding) - top,
	};
	let best: Region | undefined;
	for (const [aspect, ratio] of ASPECTS) {
		const w = Math.max(padded.width, Math.round(padded.height * ratio));
		const h = Math.max(padded.height, Math.round(padded.width / ratio));
		if (w > width || h > height || (best !== undefined && w * h >= best.width * best.height)) continue;
		best = {
			aspect,
			width: w,
			height: h,
			x: within(padded.x - ((w - padded.width) >> 1), width - w),
			y: within(padded.y - ((h - padded.height) >> 1), height - h),
		};
	}
	if (best !== undefined) return best;
	const shape = padded.width / padded.height;
	const distance = (ratio: number) => Math.abs(Math.log(ratio / shape));
	const [aspect] = ASPECTS.reduce((near, one) => (distance(one[1]) < distance(near[1]) ? one : near));
	return { ...padded, aspect };
}

const within = (value: number, last: number) => Math.min(Math.max(value, 0), last);

/**
 * `white` softened over `radius` pixels, inwards alone: a pixel the mask leaves black stays black, so the soft edge
 * never reaches outside what was painted. The image's own edge is no edge of the mask.
 */
export function feathered(white: Uint8Array, width: number, radius: number): Uint8Array {
	if (radius === 0) return white;
	const height = white.length / width;
	// Two box passes make the ramp a smooth one.
	let soft = white;
	for (const reach of [Math.ceil(radius / 2), Math.floor(radius / 2)]) {
		if (reach === 0) continue;
		soft = boxed(soft, width, height, reach, 1, width);
		soft = boxed(soft, height, width, reach, width, 1);
	}
	// From half (the edge itself) to full, so the ramp starts at 0 on the edge and ends at the mask's own value.
	return white.map((value, at) => Math.min(value, Math.max(0, 2 * soft[at]! - 255)));
}

/** A running mean over `2 * reach + 1` values along lines of `length`, the end values repeated past the ends. */
function boxed(
	values: Uint8Array,
	length: number,
	lines: number,
	reach: number,
	step: number,
	line: number,
): Uint8Array {
	const mean = new Uint8Array(values.length);
	const size = 2 * reach + 1;
	for (let l = 0; l < lines; l++) {
		const at = (index: number) => values[l * line + within(index, length - 1) * step]!;
		let sum = 0;
		for (let i = -reach; i <= reach; i++) sum += at(i);
		for (let i = 0; i < length; i++) {
			mean[l * line + i * step] = Math.round(sum / size);
			sum += at(i + reach + 1) - at(i - reach);
		}
	}
	return mean;
}

/** `source` with `patch` laid over `box` through `mask` (the whole image's, 0 keeps the source's exact pixel). */
export function blended(source: Frame, patch: Frame, box: Box, mask: Uint8Array): Frame {
	const rgba = source.rgba.slice();
	for (let y = 0; y < box.height; y++) {
		for (let x = 0; x < box.width; x++) {
			const at = (y + box.y) * source.width + x + box.x;
			const share = mask[at]!;
			if (share === 0) continue;
			const from = (y * box.width + x) * 4;
			for (let c = 0; c < 4; c++) {
				const old = rgba[at * 4 + c]!;
				rgba[at * 4 + c] = Math.round((patch.rgba[from + c]! * share + old * (255 - share)) / 255);
			}
		}
	}
	return { ...source, rgba };
}
