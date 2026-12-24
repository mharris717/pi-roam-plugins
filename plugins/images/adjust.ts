// The steps that change colours or the canvas, on straight-alpha RGBA like `frame.ts`: plain arithmetic, the same bytes
// on every host. Transparency is kept unless a step says otherwise.
import { type Box, composited, cropped, type Frame, type Rgba, solid } from "./frame.ts";
import { ImageRefusal } from "./refusal.ts";

type Rgb = readonly [number, number, number];

const luminance = (red: number, green: number, blue: number) => (red * 299 + green * 587 + blue * 114) / 1000;

/** `frame` with each pixel's colour changed by `change`; a `Uint8ClampedArray` rounds and clamps what it gives. */
function recoloured(frame: Frame, change: (red: number, green: number, blue: number) => Rgb): Frame {
	const rgba = new Uint8ClampedArray(frame.rgba);
	for (let at = 0; at < rgba.length; at += 4) {
		const [red, green, blue] = change(rgba[at]!, rgba[at + 1]!, rgba[at + 2]!);
		rgba[at] = red;
		rgba[at + 1] = green;
		rgba[at + 2] = blue;
	}
	return { ...frame, rgba: new Uint8Array(rgba.buffer) };
}

/** `frame` with every channel value put through `curve`. */
function curved(frame: Frame, curve: (value: number) => number): Frame {
	const table = Uint8ClampedArray.from({ length: 256 }, (_, value) => curve(value));
	return recoloured(frame, (red, green, blue) => [table[red]!, table[green]!, table[blue]!]);
}

/** What `adjust` changes: multipliers around 1, the hue in degrees. */
export type Adjustment = {
	readonly brightness?: number;
	readonly contrast?: number;
	readonly saturation?: number;
	readonly hue?: number;
	readonly gamma?: number;
};

/** Brightness, contrast and gamma as one curve, then saturation and hue around each pixel's luminance. */
export function adjusted(
	frame: Frame,
	{ brightness = 1, contrast = 1, saturation = 1, hue = 0, gamma = 1 }: Adjustment,
): Frame {
	const toned =
		brightness === 1 && contrast === 1 && gamma === 1
			? frame
			: curved(
					frame,
					(value) =>
						255 * Math.min(1, Math.max(0, (value * brightness - 128) * contrast + 128) / 255) ** (1 / gamma),
				);
	if (saturation === 1 && hue % 360 === 0) return toned;
	const angle = (hue * Math.PI) / 180;
	const [cos, sin] = [Math.cos(angle) * saturation, Math.sin(angle) * saturation];
	return recoloured(toned, (red, green, blue) => {
		// The colour's distance from its grey (Y'IQ), turned and scaled.
		const grey = luminance(red, green, blue);
		const i = 0.596 * red - 0.274 * green - 0.322 * blue;
		const q = 0.211 * red - 0.523 * green + 0.312 * blue;
		const turnedI = i * cos - q * sin;
		const turnedQ = i * sin + q * cos;
		return [
			grey + 0.956 * turnedI + 0.621 * turnedQ,
			grey - 0.272 * turnedI - 0.647 * turnedQ,
			grey - 1.106 * turnedI + 1.703 * turnedQ,
		];
	});
}

export function greyscaled(frame: Frame): Frame {
	return recoloured(frame, (red, green, blue) => {
		const grey = luminance(red, green, blue);
		return [grey, grey, grey];
	});
}

export function negated(frame: Frame): Frame {
	return curved(frame, (value) => 255 - value);
}

/** White where the luminance is at least `value`, black elsewhere. */
export function thresholded(frame: Frame, value: number): Frame {
	return recoloured(frame, (red, green, blue) => {
		const shade = Math.round(luminance(red, green, blue)) >= value ? 255 : 0;
		return [shade, shade, shade];
	});
}

/** Shades of one colour: black stays, white becomes `color`. */
export function tinted(frame: Frame, [red, green, blue]: Rgba): Frame {
	return recoloured(frame, (r, g, b) => {
		const share = luminance(r, g, b) / 255;
		return [red * share, green * share, blue * share];
	});
}

/** The levels stretched so the darkest and lightest hundredth of the pixels are black and white; hues keep. */
export function normalized(frame: Frame): Frame {
	const counts = new Uint32Array(256);
	let seen = 0;
	for (let at = 0; at < frame.rgba.length; at += 4) {
		if (frame.rgba[at + 3] === 0) continue;
		const value = Math.round(luminance(frame.rgba[at]!, frame.rgba[at + 1]!, frame.rgba[at + 2]!));
		counts[value] = counts[value]! + 1;
		seen += 1;
	}
	const cut = seen / 100;
	const edge = (order: readonly number[]) => {
		let passed = 0;
		return order.find((value) => {
			passed += counts[value]!;
			return passed > cut;
		});
	};
	const values = Array.from(counts.keys());
	const dark = edge(values) ?? 0;
	const light = edge(values.toReversed()) ?? 255;
	return light <= dark ? frame : curved(frame, (value) => ((value - dark) * 255) / (light - dark));
}

export const CHANNELS = ["red", "green", "blue", "alpha"] as const;

/** One channel as an opaque grey picture: `alpha` is the transparency as a mask. */
export function channelOf(frame: Frame, channel: (typeof CHANNELS)[number]): Frame {
	const offset = CHANNELS.indexOf(channel);
	const rgba = new Uint8Array(frame.rgba.length);
	for (let at = 0; at < rgba.length; at += 4)
		rgba.fill(frame.rgba[at + offset]!, at, at + 3).fill(255, at + 3, at + 4);
	return { ...frame, rgba };
}

/** Whether the pixel at byte `at` is within `tolerance` of `color` in every channel; two clear pixels are the same. */
function near(rgba: Uint8Array, at: number, color: Rgba, tolerance: number): boolean {
	if (rgba[at + 3] === 0 && color[3] === 0) return true;
	return color.every((value, channel) => Math.abs(rgba[at + channel]! - value) <= tolerance);
}

/** `frame` with every pixel near `color` transparent. */
export function cleared(frame: Frame, color: Rgba, tolerance: number): Frame {
	const rgba = frame.rgba.slice();
	for (let at = 0; at < rgba.length; at += 4) if (near(rgba, at, color, tolerance)) rgba[at + 3] = 0;
	return { ...frame, rgba };
}

/** What stays of `frames` when the border like each one's top left pixel is cut; one box for them all. */
export function contentBox(frames: readonly Frame[], tolerance: number): Box {
	let [left, top, right, bottom] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, -1, -1];
	for (const { rgba, width, height } of frames) {
		const corner: Rgba = [rgba[0]!, rgba[1]!, rgba[2]!, rgba[3]!];
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (near(rgba, (y * width + x) * 4, corner, tolerance)) continue;
				left = Math.min(left, x);
				right = Math.max(right, x);
				top = Math.min(top, y);
				bottom = Math.max(bottom, y);
			}
		}
	}
	if (right < 0) throw new ImageRefusal("trim would leave nothing: the image is one colour");
	return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** Pixels added on each side. */
export type Sides = { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };

/** `frame` with `sides` added around it in `color`. */
export function extended(frame: Frame, { top, right, bottom, left }: Sides, color: Rgba): Frame {
	const canvas = solid(frame.width + left + right, frame.height + top + bottom, color);
	return { ...composited(canvas, frame, left, top, 1), delayMs: frame.delayMs };
}

/** `[a, b, c, d]`: a point (x, y) goes to (ax + by, cx + dy). */
export type Matrix = readonly [number, number, number, number];

/** The clockwise turn by `degrees`. */
export function turn(degrees: number): Matrix {
	const angle = (degrees * Math.PI) / 180;
	return [Math.cos(angle), -Math.sin(angle), Math.sin(angle), Math.cos(angle)];
}

/** The size `matrix` makes of a `width` by `height` picture. */
export function transformedSize([a, b, c, d]: Matrix, width: number, height: number): readonly [number, number] {
	// Rounded first: a turn's cosine is off by a hair, which must not add a pixel.
	const side = (across: number, down: number) =>
		Math.max(1, Math.ceil(Number((Math.abs(across) * width + Math.abs(down) * height).toFixed(6))));
	return [side(a, b), side(c, d)];
}

/** `frame` put through `matrix` around its middle, the canvas grown to hold it, on `color`; bilinear. */
export function transformed(frame: Frame, matrix: Matrix, color: Rgba): Frame {
	const [a, b, c, d] = matrix;
	const determinant = a * d - b * c;
	if (Math.abs(determinant) < 1e-6) throw new ImageRefusal("the affine matrix flattens the image to a line");
	const [width, height] = transformedSize(matrix, frame.width, frame.height);
	const rgba = new Uint8ClampedArray(width * height * 4);
	const sum = [0, 0, 0, 0];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const [dx, dy] = [x + 0.5 - width / 2, y + 0.5 - height / 2];
			const fromX = (d * dx - b * dy) / determinant + frame.width / 2 - 0.5;
			const fromY = (a * dy - c * dx) / determinant + frame.height / 2 - 0.5;
			sum.fill(0);
			for (let corner = 0; corner < 4; corner++) {
				const atX = Math.floor(fromX) + (corner & 1);
				const atY = Math.floor(fromY) + (corner >> 1);
				if (atX < 0 || atY < 0 || atX >= frame.width || atY >= frame.height) continue;
				const at = (atY * frame.width + atX) * 4;
				// Weighed by alpha, so a clear neighbour's colour doesn't bleed in.
				const share = (1 - Math.abs(fromX - atX)) * (1 - Math.abs(fromY - atY)) * (frame.rgba[at + 3]! / 255);
				for (let channel = 0; channel < 3; channel++) sum[channel]! += frame.rgba[at + channel]! * share;
				sum[3]! += share;
			}
			const alpha = sum[3]!;
			if (alpha === 0) continue;
			rgba.set([sum[0]! / alpha, sum[1]! / alpha, sum[2]! / alpha, alpha * 255], (y * width + x) * 4);
		}
	}
	const turned = { width, height, rgba: new Uint8Array(rgba.buffer), delayMs: frame.delayMs };
	return color[3] === 0
		? turned
		: { ...composited(solid(width, height, color), turned, 0, 0, 1), delayMs: frame.delayMs };
}

/** `frame`, a sprite sheet of `columns` by `rows` cells, as its first `count` cells in reading order. */
export function cells(frame: Frame, columns: number, rows: number, count: number): Frame[] {
	const width = Math.floor(frame.width / columns);
	const height = Math.floor(frame.height / rows);
	if (width < 1 || height < 1) {
		throw new ImageRefusal(`a ${frame.width}x${frame.height} sheet has no ${columns} by ${rows} cells`);
	}
	if (count > columns * rows) throw new ImageRefusal(`the sheet has ${columns * rows} cells, not ${count}`);
	return Array.from({ length: count }, (_, index) =>
		cropped(frame, { x: (index % columns) * width, y: Math.floor(index / columns) * height, width, height }),
	);
}
