// The steps of `process`: what each takes and what it does to every frame.
import {
	bool,
	type Context,
	int,
	lit,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	tuple,
	union,
} from "@earendil-works/pi-roam/v1";
import {
	adjusted,
	CHANNELS,
	channelOf,
	cleared,
	contentBox,
	extended,
	greyscaled,
	negated,
	normalized,
	thresholded,
	tinted,
	transformed,
	transformedSize,
	turn,
} from "./adjust.ts";
import { checkSize, type ImageEngine, MAX_SIDE, type Picture } from "./engine.ts";
import {
	composited,
	cropped,
	type Frame,
	flattened,
	flipped,
	masked,
	parseColor,
	type Rgba,
	rotated,
	solid,
} from "./frame.ts";
import { ImageRefusal } from "./refusal.ts";
import { GRAVITIES, gravityPlace, textSvg } from "./text.ts";

export const PathText = str({ min: 1, max: 4096 });
export const Side = int({ min: 1, max: MAX_SIDE });
export const Color = str({ min: 1, max: 20 });
const Place = int({ min: -MAX_SIDE, max: MAX_SIDE });
const Border = int({ min: 0, max: MAX_SIDE });
const Tolerance = int({ min: 0, max: 255 });
const Gravity = oneOf(...GRAVITIES);
const Factor = num({ min: 0, max: 100 });

/** One step, by its `op`. */
export const Step = union([
	obj({
		op: lit("resize"),
		width: opt(Side),
		height: opt(Side),
		fit: opt(oneOf("inside", "outside", "cover", "contain", "fill")),
		background: opt(Color),
		enlarge: opt(bool()),
	}),
	obj({
		op: lit("crop"),
		x: Border,
		y: Border,
		width: Side,
		height: Side,
	}),
	obj({ op: lit("trim"), tolerance: opt(Tolerance) }),
	obj({
		op: lit("extend"),
		top: opt(Border),
		right: opt(Border),
		bottom: opt(Border),
		left: opt(Border),
		background: opt(Color),
	}),
	obj({ op: lit("rotate"), degrees: num({ min: -360, max: 360 }), background: opt(Color) }),
	obj({ op: lit("flip"), axis: oneOf("horizontal", "vertical") }),
	obj({ op: lit("affine"), matrix: tuple([num(), num(), num(), num()]), background: opt(Color) }),
	obj({
		op: lit("composite"),
		image: PathText,
		gravity: opt(Gravity),
		x: opt(Place),
		y: opt(Place),
		width: opt(Side),
		height: opt(Side),
		opacity: opt(num({ min: 0, max: 1 })),
	}),
	obj({
		op: lit("text"),
		text: str({ min: 1, max: 2000 }),
		size: opt(int({ min: 4, max: 2000 })),
		color: opt(Color),
		outline: opt(Color),
		bold: opt(bool()),
		gravity: opt(Gravity),
		margin: opt(Border),
	}),
	obj({ op: lit("mask"), mask: PathText, invert: opt(bool()) }),
	obj({ op: lit("flatten"), background: opt(Color) }),
	obj({ op: lit("clear"), color: opt(Color), tolerance: opt(Tolerance) }),
	obj({ op: lit("channel"), channel: oneOf(...CHANNELS) }),
	obj({
		op: lit("adjust"),
		brightness: opt(Factor),
		contrast: opt(Factor),
		saturation: opt(Factor),
		hue: opt(num({ min: -360, max: 360 })),
		gamma: opt(num({ min: 0.1, max: 10 })),
	}),
	obj({ op: lit("greyscale") }),
	obj({ op: lit("negate") }),
	obj({ op: lit("normalize") }),
	obj({ op: lit("tint"), color: Color }),
	obj({ op: lit("threshold"), value: opt(Tolerance) }),
	obj({ op: lit("clahe"), tiles: opt(int({ min: 2, max: 64 })) }),
	obj({ op: lit("blur"), sigma: opt(num({ min: 0.1, max: 200 })) }),
	obj({ op: lit("sharpen"), sigma: opt(num({ min: 0.1, max: 20 })) }),
	obj({ op: lit("median"), radius: opt(int({ min: 1, max: 20 })) }),
]);
export type Step = Static<typeof Step>;

/** `frames` after one step. */
export async function stepped(
	engine: ImageEngine,
	frames: readonly Frame[],
	step: Step,
	load: (path: string, svg?: { width?: number; height?: number }) => Promise<Picture>,
	context: Context,
): Promise<Frame[]> {
	const each = async (change: (frame: Frame) => Frame | Promise<Frame>) => {
		const changed: Frame[] = [];
		for (const frame of frames) {
			context.abortSignal?.throwIfAborted();
			changed.push(await change(frame));
		}
		const [size] = changed;
		if (size !== undefined) checkSize(size.width, size.height, changed.length, `the image after ${step.op}`);
		return changed;
	};
	switch (step.op) {
		case "resize":
			return each((frame) => resizedTo(engine, frame, step));
		case "crop":
			return each((frame) => cropped(frame, step));
		case "rotate":
			return each((frame) => turned(frame, step.degrees, parseColor(step.background ?? "transparent")));
		case "flip":
			return each((frame) => flipped(frame, step.axis));
		case "affine":
			return each((frame) => reshaped(frame, step.matrix, parseColor(step.background ?? "transparent")));
		case "trim": {
			const box = contentBox(frames, step.tolerance ?? 10);
			return each((frame) => cropped(frame, box));
		}
		case "extend": {
			const { top = 0, right = 0, bottom = 0, left = 0 } = step;
			const color = parseColor(step.background ?? "transparent");
			return each((frame) => {
				checkSize(frame.width + left + right, frame.height + top + bottom, frames.length, "the extended image");
				return extended(frame, { top, right, bottom, left }, color);
			});
		}
		case "flatten": {
			const color = parseColor(step.background ?? "white");
			return each((frame) => flattened(frame, color));
		}
		case "composite": {
			const { width, height } = step;
			const sized = { ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) };
			let over = frameAt((await load(step.image, sized)).frames, 0);
			if (width !== undefined || height !== undefined) {
				const [w, h] = scaled(over, width, height);
				over = await engine.resized(over, w, h);
			}
			return each((frame) => {
				const [left, top] = gravityPlace(frame, over, step.gravity ?? "northwest");
				return composited(frame, over, left + (step.x ?? 0), top + (step.y ?? 0), step.opacity ?? 1);
			});
		}
		case "text":
			return each(async (frame) => {
				const svg = new TextEncoder().encode(textSvg(frame, step));
				return composited(frame, frameAt((await engine.decode(svg, "the text")).frames, 0), 0, 0, 1);
			});
		case "mask": {
			const mask = frameAt((await load(step.mask)).frames, 0);
			return each((frame) => masked(frame, mask, step.invert ?? false));
		}
		case "clear": {
			const color = parseColor(step.color ?? "white");
			return each((frame) => cleared(frame, color, step.tolerance ?? 10));
		}
		case "channel":
			return each((frame) => channelOf(frame, step.channel));
		case "adjust":
			return each((frame) => adjusted(frame, step));
		case "greyscale":
			return each(greyscaled);
		case "negate":
			return each(negated);
		case "normalize":
			return each(normalized);
		case "tint": {
			const color = parseColor(step.color);
			return each((frame) => tinted(frame, color));
		}
		case "threshold":
			return each((frame) => thresholded(frame, step.value ?? 128));
		case "clahe":
			return each((frame) => engine.filtered(frame, { kind: "clahe", tiles: step.tiles ?? 8 }));
		case "blur":
			return each((frame) => engine.filtered(frame, { kind: "blur", sigma: step.sigma ?? 3 }));
		case "sharpen":
			return each((frame) => engine.filtered(frame, { kind: "sharpen", sigma: step.sigma ?? 1 }));
		case "median":
			return each((frame) => engine.filtered(frame, { kind: "median", radius: step.radius ?? 1 }));
	}
}

/** Frame `index`; refused when there is none. */
export function frameAt(frames: readonly Frame[], index: number): Frame {
	const frame = frames[index];
	if (frame === undefined) throw new ImageRefusal(`there is no frame ${index}: the image has ${frames.length}`);
	return frame;
}

/** `frame` turned clockwise: by quarters pixel for pixel, else redrawn on a canvas that holds it, `color` around. */
function turned(frame: Frame, degrees: number, color: Rgba): Frame {
	const angle = ((degrees % 360) + 360) % 360;
	if (angle === 0) return frame;
	if (angle === 90 || angle === 180 || angle === 270) return rotated(frame, angle);
	return reshaped(frame, turn(angle), color);
}

function reshaped(frame: Frame, matrix: Parameters<typeof transformed>[1], color: Rgba): Frame {
	const [width, height] = transformedSize(matrix, frame.width, frame.height);
	checkSize(width, height, 1, "the image it makes");
	return transformed(frame, matrix, color);
}

/** `frame`'s size scaled to the side(s) given: a side left out follows the shape. */
function scaled(frame: Frame, width: number | undefined, height: number | undefined): readonly [number, number] {
	return [
		width ?? Math.max(1, Math.round((frame.width * height!) / frame.height)),
		height ?? Math.max(1, Math.round((frame.height * width!) / frame.width)),
	];
}

/** One frame resized as `fit` says (see the help). */
async function resizedTo(
	engine: ImageEngine,
	frame: Frame,
	{ width, height, fit = "inside", background, enlarge = true }: Extract<Step, { op: "resize" }>,
): Promise<Frame> {
	if (width === undefined && height === undefined) throw new ImageRefusal("resize needs a width, a height or both");
	if (width === undefined || height === undefined) {
		const [w, h] = scaled(frame, width, height);
		return !enlarge && w > frame.width ? frame : engine.resized(frame, w, h);
	}
	if (fit === "fill") return engine.resized(frame, width, height);
	const ratios = [width / frame.width, height / frame.height] as const;
	const most = enlarge ? Number.POSITIVE_INFINITY : 1;
	const ratio =
		fit === "cover"
			? Math.max(...ratios)
			: Math.min(fit === "outside" ? Math.max(...ratios) : Math.min(...ratios), most);
	const w = Math.max(1, Math.round(frame.width * ratio));
	const h = Math.max(1, Math.round(frame.height * ratio));
	if (fit === "cover") {
		// Cut to the shape first, so a wide source is never enlarged past the limits.
		const cutWidth = Math.min(frame.width, Math.max(1, Math.round(width / ratio)));
		const cutHeight = Math.min(frame.height, Math.max(1, Math.round(height / ratio)));
		const cut = cropped(frame, {
			x: (frame.width - cutWidth) >> 1,
			y: (frame.height - cutHeight) >> 1,
			width: cutWidth,
			height: cutHeight,
		});
		return engine.resized(cut, width, height);
	}
	const inside = await engine.resized(frame, w, h);
	if (fit !== "contain") return inside;
	const color: Rgba = parseColor(background ?? "transparent");
	const canvas = composited(solid(width, height, color), inside, (width - w) >> 1, (height - h) >> 1, 1);
	return { ...canvas, delayMs: frame.delayMs };
}
