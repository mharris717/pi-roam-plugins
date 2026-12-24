// The computing of `inpaint`, on the image thread, in two parts around the model's call: what the model is sent, and its
// answer laid back into the picture. The files are decoded for each, so no thread waits minutes for a model.
import type { ImageEngine, Picture } from "./engine.ts";
import { composited, cropped, type Frame, flattened, parseColor, whiteness } from "./frame.ts";
import type { OutputFormat } from "./limits.ts";
import { ImageRefusal } from "./refusal.ts";
import { blended, feathered, markedBox, type Region, regionAround } from "./region.ts";

const WHITE = parseColor("white");

/** The picture and its mask, by the names the call gave them. */
type Files = {
	readonly image: { readonly path: string; readonly bytes: Uint8Array };
	readonly mask: { readonly path: string; readonly bytes: Uint8Array };
};

/** Finds the region the mask marks, `padding` around it. */
export type RegionJob = Files & { readonly kind: "region"; readonly padding?: number };
/** The region, how soft its edge is by default, and the two pictures the model gets, as PNG. */
export type RegionMade = {
	readonly region: Region;
	readonly feather: number;
	readonly picture: Uint8Array;
	readonly mask: Uint8Array;
};

/** Lays `answer`, the model's image, over `region`. */
export type LayJob = Files & {
	readonly kind: "lay";
	readonly answer: Uint8Array;
	readonly region: Region;
	readonly feather: number;
	readonly format: OutputFormat;
	readonly quality?: number;
};
export type LayMade = { readonly file: Uint8Array; readonly width: number; readonly height: number };

export async function regionFound(engine: ImageEngine, { padding, ...files }: RegionJob): Promise<RegionMade> {
	const { source, white } = await opened(engine, files);
	const marked = markedBox(white, source.width);
	const longest = Math.max(marked.width, marked.height);
	const region = regionAround(marked, padding ?? Math.max(32, Math.round(longest / 2)), source.width, source.height);
	return {
		region,
		feather: Math.min(16, Math.max(2, Math.round(longest / 40))),
		picture: await sent(engine, cropped(source, region)),
		mask: await sent(engine, cropped(maskPicture(white, source), region)),
	};
}

export async function answerLaid(engine: ImageEngine, job: LayJob): Promise<LayMade> {
	const { region, feather, format, quality } = job;
	const { picture, source, white } = await opened(engine, job);
	const [answer] = (await engine.decode(job.answer, "the model's image")).frames;
	const patch = await engine.resized(shaped(answer!, region.width / region.height), region.width, region.height);
	// Over the source, so an answer with transparency cuts no hole in it.
	const laid = composited(cropped(source, region), patch, 0, 0, 1);
	const frame = blended(source, laid, region, feathered(white, source.width, feather));
	const file = await engine.encode({ ...picture, frames: [frame] }, format, {
		background: WHITE,
		...(quality === undefined ? {} : { quality }),
	});
	return { file, width: frame.width, height: frame.height };
}

/** The picture's one frame, and how white the mask is at each of its pixels. */
async function opened(
	engine: ImageEngine,
	{ image, mask }: Files,
): Promise<{ readonly picture: Picture; readonly source: Frame; readonly white: Uint8Array }> {
	const picture = await engine.decode(image.bytes, image.path);
	const [source] = picture.frames;
	const [painted] = (await engine.decode(mask.bytes, mask.path)).frames;
	if (source === undefined || painted === undefined) throw new ImageRefusal("the image or the mask has no frame");
	if (picture.frames.length > 1) throw new ImageRefusal(`${image.path} is animated: inpaint one frame of it`);
	if (!sameShape(painted, source)) {
		throw new ImageRefusal(
			`the mask is ${painted.width}x${painted.height} and the image ${source.width}x${source.height}: they must have the same shape`,
		);
	}
	return { picture, source, white: whiteness(await engine.resized(painted, source.width, source.height)) };
}

/** Whether `one` is `other` at another scale: a hundredth off, or a side rounded to whole pixels. */
function sameShape(one: Frame, other: Frame): boolean {
	const width = (one.height * other.width) / other.height;
	const height = (one.width * other.height) / other.width;
	return (
		Math.abs(width / one.width - 1) <= 0.01 || Math.abs(width - one.width) <= 1 || Math.abs(height - one.height) <= 1
	);
}

/** The most pixels a region's side is sent with: more costs tokens and image models answer no finer. */
const SENT_SIDE = 2048;

/** A frame as the model gets it: a PNG, at most `SENT_SIDE` a side, transparency on white. */
async function sent(engine: ImageEngine, frame: Frame): Promise<Uint8Array> {
	const scale = Math.min(1, SENT_SIDE / Math.max(frame.width, frame.height));
	const fitted = await engine.resized(
		flattened(frame, WHITE),
		Math.max(1, Math.round(frame.width * scale)),
		Math.max(1, Math.round(frame.height * scale)),
	);
	return engine.encode({ frames: [fitted] }, "png", { background: WHITE });
}

/** The mask as an opaque black and white picture. */
function maskPicture(white: Uint8Array, { width, height }: Frame): Frame {
	const rgba = new Uint8Array(white.length * 4);
	for (const [at, value] of white.entries()) rgba.set([value, value, value, 255], at * 4);
	return { width, height, rgba, delayMs: 0 };
}

/** The middle of `frame` in shape `ratio`: a model that answers another shape is cut to it, never squeezed. */
function shaped(frame: Frame, ratio: number): Frame {
	const width = Math.min(frame.width, Math.max(1, Math.round(frame.height * ratio)));
	const height = Math.min(frame.height, Math.max(1, Math.round(frame.width / ratio)));
	return cropped(frame, { x: (frame.width - width) >> 1, y: (frame.height - height) >> 1, width, height });
}
