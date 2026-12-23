// `inpaint`: a masked part of an image made anew by an image model, everything outside the mask untouched. The model
// gets the region around the mask (`region.ts`) and the mask as two pictures and the instruction; its answer is fitted
// to the region and laid back through the softened mask. Called through the harness's `Models` with the session's own
// model provider, as `generate_images` is. Paid: every refusal that needs no model comes before the call.
import { bool, type Context, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import type { ExecutionEnv, ImageContent, Models, Usage } from "@earendil-works/pi-roam/v1/worker";
import type { TypedModelAccess } from "@earendil-works/pi-roam/v1/worker/providers";
import type { ImageEngine } from "./engine.ts";
import { MAX_SIDE, OUTPUT_FORMATS } from "./engine.ts";
import { readImage, targetAt, writeImage } from "./files.ts";
import { cropped, type Frame, flattened, whiteness } from "./frame.ts";
import { ImageRefusal } from "./refusal.ts";
import { blended, feathered, markedBox, regionAround } from "./region.ts";
import { PathText } from "./steps.ts";

/** What `inpaint` takes. */
export const InpaintArgs = obj({
	provider: ProviderId,
	model: ModelId,
	image: PathText,
	mask: PathText,
	prompt: str({ min: 1, max: 20_000 }),
	output: PathText,
	overwrite: opt(bool()),
	format: opt(oneOf(...OUTPUT_FORMATS)),
	quality: opt(int({ min: 1, max: 100 })),
	padding: opt(int({ min: 0, max: MAX_SIDE })),
	feather: opt(int({ min: 0, max: 256 })),
	size: opt(str({ max: 20 })),
});

/** What `inpaint` answers: the file written and the region the model made; or why the model made none. */
export const Inpainted = obj({
	stopReason: oneOf("stop", "error", "aborted"),
	errorMessage: opt(str()),
	path: opt(str()),
	width: opt(int()),
	height: opt(int()),
	bytes: opt(int()),
	region: opt(obj({ x: int(), y: int(), width: int(), height: int() })),
});

/** The most pixels a region's side is sent with: more costs tokens and image models answer no finer. */
const SENT_SIDE = 2048;

/** Runs one `inpaint` call; `usage` is the model's, for the harness to count. */
export async function inpaintImage(
	engine: ImageEngine,
	env: ExecutionEnv,
	{ typed, models }: { readonly typed: TypedModelAccess; readonly models: Pick<Models, "generateImages"> },
	args: Static<typeof InpaintArgs>,
	context: Context,
): Promise<{ readonly answer: Static<typeof Inpainted>; readonly usage?: Usage }> {
	const target = await targetAt(env, args.output, args, context);
	const read = async (path: string) => engine.decode(await readImage(env, path, context), path);
	const picture = await read(args.image);
	const mask = await read(args.mask);
	const [source] = picture.frames;
	const [painted] = mask.frames;
	if (source === undefined || painted === undefined) throw new ImageRefusal("the image or the mask has no frame");
	if (picture.frames.length > 1) throw new ImageRefusal(`${args.image} is animated: inpaint one frame of it`);
	if (Math.abs(painted.width / painted.height / (source.width / source.height) - 1) > 0.01) {
		throw new ImageRefusal(
			`the mask is ${painted.width}x${painted.height} and the image ${source.width}x${source.height}: they must have the same shape`,
		);
	}
	const white = whiteness(await engine.resized(painted, source.width, source.height));
	const marked = markedBox(white, source.width);
	const longest = Math.max(marked.width, marked.height);
	const region = regionAround(
		marked,
		args.padding ?? Math.max(32, Math.round(longest / 2)),
		source.width,
		source.height,
	);
	const found = await imageModel(typed, args, context);
	const result = await models.generateImages(
		found,
		{
			input: [
				{ type: "text", text: instruction(args.prompt) },
				await sent(engine, cropped(source, region)),
				await sent(engine, cropped(maskPicture(white, source), region)),
			],
		},
		{
			aspectRatio: region.aspect,
			...(args.size === undefined ? {} : { size: args.size }),
			...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
		},
	);
	const usage = result.usage === undefined ? {} : { usage: result.usage };
	const made = result.output.find((part): part is ImageContent => part.type === "image");
	if (result.stopReason !== "stop" || made === undefined) {
		const said = result.output.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
		return {
			answer: {
				stopReason: result.stopReason === "stop" ? "error" : result.stopReason,
				errorMessage:
					result.errorMessage ?? `the model made no image${said === "" ? "" : `: ${said.slice(0, 500)}`}`,
			},
			...usage,
		};
	}
	const [answer] = (await engine.decode(Buffer.from(made.data, "base64"), "the model's image")).frames;
	const patch = await engine.resized(shaped(answer!, region.width / region.height), region.width, region.height);
	const feather = args.feather ?? Math.min(16, Math.max(2, Math.round(longest / 40)));
	const frame = blended(source, patch, region, feathered(white, source.width, feather));
	const bytes = await engine.encode({ ...picture, frames: [frame] }, target.format, {
		background: [255, 255, 255, 255],
		...(args.quality === undefined ? {} : { quality: args.quality }),
	});
	await writeImage(env, target, bytes, context);
	const { x, y, width, height } = region;
	return {
		answer: {
			stopReason: "stop",
			path: target.path,
			width: frame.width,
			height: frame.height,
			bytes: bytes.length,
			region: { x, y, width, height },
		},
		...usage,
	};
}

/** The image model the call names; refused when it takes no pictures. */
async function imageModel(
	typed: TypedModelAccess,
	{ provider, model }: Pick<Static<typeof InpaintArgs>, "provider" | "model">,
	context: Context,
) {
	const found = await typed.model(provider, model, "image", context);
	if (!found.input.includes("image")) {
		throw new ImageRefusal(
			`${model} takes no pictures, so it can't inpaint: pick an image model whose input has image`,
		);
	}
	return found;
}

/** What the model is told around the person's words. */
function instruction(prompt: string): string {
	return (
		"Edit the first image. The second image is its mask, at the same framing: change only what is white in the mask, " +
		"and keep everything that is black exactly as it is. Match the surrounding light, perspective, texture and style, " +
		"so the edit has no visible edge. Answer with the whole first image, edited, at the same framing, without the " +
		`mask.\n\nThe edit: ${prompt}`
	);
}

/** A frame as the model gets it: a PNG, at most `SENT_SIDE` a side, transparency on white. */
async function sent(engine: ImageEngine, frame: Frame): Promise<ImageContent> {
	const scale = Math.min(1, SENT_SIDE / Math.max(frame.width, frame.height));
	const fitted = await engine.resized(
		flattened(frame, [255, 255, 255, 255]),
		Math.max(1, Math.round(frame.width * scale)),
		Math.max(1, Math.round(frame.height * scale)),
	);
	const bytes = await engine.encode({ frames: [fitted] }, "png", { background: [255, 255, 255, 255] });
	return { type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: "image/png" };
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
