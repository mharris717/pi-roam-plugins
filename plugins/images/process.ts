// `process`: one or more images through a list of steps into one file. Every step runs on every frame, in order.
import { arr, bool, type Context, int, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { cells } from "./adjust.ts";
import { checkSize, DEFAULT_DELAY_MS, type ImageEngine, MAX_FRAMES, OUTPUT_FORMATS, type Picture } from "./engine.ts";
import { readImage, type Target, targetAt, writeImage } from "./files.ts";
import { type Frame, hasAlpha, parseColor } from "./frame.ts";
import { ImageRefusal } from "./refusal.ts";
import { Color, frameAt, PathText, Side, Step, stepped } from "./steps.ts";

const Delay = int({ min: 10, max: 60_000 });
const Cells = int({ min: 1, max: MAX_FRAMES });

/** What `process` takes. */
export const ProcessArgs = obj({
	input: union([PathText, arr(PathText, { min: 1, max: MAX_FRAMES })]),
	output: opt(PathText),
	overwrite: opt(bool()),
	format: opt(oneOf(...OUTPUT_FORMATS)),
	steps: opt(arr(Step, { max: 50 })),
	quality: opt(int({ min: 1, max: 100 })),
	background: opt(Color),
	svg: opt(obj({ width: opt(Side), height: opt(Side) })),
	sheet: opt(obj({ columns: opt(Cells), rows: opt(Cells), count: opt(Cells) })),
	frame: opt(int({ min: 0, max: MAX_FRAMES - 1 })),
	delay: opt(union([Delay, arr(Delay, { min: 1, max: MAX_FRAMES })])),
	loop: opt(int({ min: 0, max: 1000 })),
});
export type ProcessArgs = Static<typeof ProcessArgs>;

/** What `process` answers: the file written (`paths` when each frame has one), or the input's facts without `output`. */
export const Processed = obj({
	path: opt(str()),
	paths: opt(arr(str())),
	format: oneOf(...OUTPUT_FORMATS, "svg"),
	width: int(),
	height: int(),
	frames: int(),
	/** How long an animation plays once, in milliseconds. */
	duration: opt(int()),
	/** Whether any pixel is not opaque. */
	alpha: bool(),
	bytes: int(),
});
type Processed = Static<typeof Processed>;

/** Where an `output` has a frame's number: each frame is a file of its own. */
const NUMBER = "{n}";

/** Runs one `process` call. */
export async function processImage(
	engine: ImageEngine,
	env: ExecutionEnv,
	args: ProcessArgs,
	context: Context,
): Promise<Processed> {
	const { output } = args;
	if (output === undefined) return inspected(engine, env, args, context);
	const each = output.includes(NUMBER);
	// A name for every frame is checked once their number is known: here for its format, and that it can be written.
	const target = await targetAt(env, each ? numbered(output, 0) : output, args, context);
	const load = async (path: string, svg = {}) => engine.decode(await readImage(env, path, context), path, svg);
	let picture = await joined(args, (path) => load(path, args.svg), context);
	if (args.frame !== undefined || (target.format !== "gif" && !each)) {
		picture = { ...picture, frames: [frameAt(picture.frames, args.frame ?? 0)] };
	}
	const targets = each
		? await Promise.all(picture.frames.map((_, index) => targetAt(env, numbered(output, index), args, context)))
		: [target];
	for (const step of args.steps ?? []) {
		picture = { ...picture, frames: await stepped(engine, picture.frames, step, load, context) };
	}
	let bytes = 0;
	for (const [index, one] of targets.entries()) {
		const frames = each ? [picture.frames[index]!] : picture.frames;
		bytes += await written({ ...picture, frames }, one);
	}
	const facts = { ...factsOf(picture.frames), format: target.format, bytes };
	return each ? { paths: targets.map(({ path }) => path), ...facts } : { path: target.path, ...facts };

	async function written(one: Picture, to: Target): Promise<number> {
		context.abortSignal?.throwIfAborted();
		const file = await engine.encode(one, to.format, {
			background: parseColor(args.background ?? "white"),
			...(args.quality === undefined ? {} : { quality: args.quality }),
			...(args.loop === undefined ? {} : { loop: args.loop }),
		});
		await writeImage(env, to, file, context);
		return file.length;
	}
}

/** The facts of the one input, nothing written. */
async function inspected(
	engine: ImageEngine,
	env: ExecutionEnv,
	{ input, steps, svg }: ProcessArgs,
	context: Context,
): Promise<Processed> {
	if (typeof input !== "string" || steps !== undefined) {
		throw new ImageRefusal("name an output: only a single input without steps can be looked at without one");
	}
	const file = await readImage(env, input, context);
	const { format, frames } = await engine.decode(file, input, svg);
	return { format, ...factsOf(frames), bytes: file.length };
}

function factsOf(frames: readonly Frame[]): Pick<Processed, "width" | "height" | "frames" | "duration" | "alpha"> {
	const { width, height } = frameAt(frames, 0);
	const duration = frames.reduce((sum, { delayMs }) => sum + delayMs, 0);
	return {
		width,
		height,
		frames: frames.length,
		...(frames.length === 1 ? {} : { duration }),
		alpha: frames.some(hasAlpha),
	};
}

/** `output` naming frame `index`: four digits, so names sort as the frames play. */
const numbered = (output: string, index: number) => output.replaceAll(NUMBER, String(index).padStart(4, "0"));

/**
 * The input's frames: an image's own, a sprite sheet's cells, or each image of a list as the next frame, all of the first
 * one's size.
 */
async function joined(
	{ input, delay, sheet }: ProcessArgs,
	load: (path: string) => Promise<Picture>,
	context: Context,
): Promise<Picture> {
	const timed = (frame: Frame, index: number): Frame => ({
		...frame,
		// A list shorter than the animation holds its last delay.
		delayMs: (Array.isArray(delay) ? (delay[index] ?? delay.at(-1)) : delay) ?? (frame.delayMs || DEFAULT_DELAY_MS),
	});
	if (typeof input === "string") {
		const picture = await load(input);
		if (sheet === undefined) return { ...picture, frames: picture.frames.map(timed) };
		const { columns = 1, rows = 1, count = columns * rows } = sheet;
		const frames = cells(frameAt(picture.frames, 0), columns, rows, count);
		checkSize(frames[0]!.width, frames[0]!.height, frames.length, "the animation");
		return { ...picture, frames: frames.map(timed) };
	}
	if (sheet !== undefined) throw new ImageRefusal("a sheet is one image, not a list");
	let first: Picture | undefined;
	const frames: Frame[] = [];
	for (const path of input) {
		context.abortSignal?.throwIfAborted();
		const picture = await load(path);
		first ??= picture;
		const [size] = first.frames;
		for (const frame of picture.frames) {
			if (size !== undefined && (frame.width !== size.width || frame.height !== size.height)) {
				throw new ImageRefusal(
					`the frames differ in size: ${path} is ${frame.width}x${frame.height}, ${input[0]} ${size.width}x${size.height}; resize them to one size first`,
				);
			}
			frames.push(timed(frame, frames.length));
		}
		if (size !== undefined) checkSize(size.width, size.height, frames.length, "the animation");
	}
	return { format: "gif", frames, ...(first?.icc === undefined ? {} : { icc: first.icc }) };
}
