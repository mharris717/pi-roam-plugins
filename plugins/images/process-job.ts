// The computing of `process`, on the image thread: the files' bytes in, the written files' bytes out.
import { cells } from "./adjust.ts";
import type { ProcessArgs, Processed } from "./args.ts";
import { checkSize, DEFAULT_DELAY_MS, type ImageEngine, type Picture, type SvgSize } from "./engine.ts";
import { type Frame, hasAlpha, parseColor } from "./frame.ts";
import type { InputFormat, OutputFormat } from "./limits.ts";
import { ImageRefusal } from "./refusal.ts";
import { frameAt, stepped } from "./steps.ts";

/** The call as the thread gets it: every file it names, by the path it names it with. */
export type ProcessJob = {
	readonly kind: "process";
	readonly args: ProcessArgs;
	readonly files: ReadonlyMap<string, Uint8Array>;
	/** What to write: `each` makes a file of every frame. None: only what the one input is. */
	readonly output?: { readonly format: OutputFormat; readonly each: boolean };
};

type Facts = Pick<Processed, "width" | "height" | "frames" | "duration" | "alpha">;
export type ProcessMade = {
	readonly files: readonly Uint8Array[];
	readonly format: InputFormat;
	readonly facts: Facts;
};

export async function processed(engine: ImageEngine, { args, files, output }: ProcessJob): Promise<ProcessMade> {
	const load = (path: string, svg?: SvgSize) => engine.decode(files.get(path)!, path, svg);
	if (output === undefined) {
		const { format, frames } = await load(args.input as string, args.svg);
		return { files: [], format, facts: factsOf(frames) };
	}
	const { format, each } = output;
	let picture = await joined(args, (path) => load(path, args.svg));
	if (args.frame !== undefined || (format !== "gif" && !each)) {
		picture = { ...picture, frames: [frameAt(picture.frames, args.frame ?? 0)] };
	}
	for (const step of args.steps ?? []) {
		picture = { ...picture, frames: await stepped(engine, picture.frames, step, load) };
	}
	const loop = args.loop ?? picture.loop;
	const options = {
		background: parseColor(args.background ?? "white"),
		...(args.quality === undefined ? {} : { quality: args.quality }),
		...(loop === undefined ? {} : { loop }),
	};
	const made: Uint8Array[] = [];
	for (const frames of each ? picture.frames.map((frame) => [frame]) : [picture.frames]) {
		made.push(await engine.encode({ ...picture, frames }, format, options));
	}
	const facts = factsOf(picture.frames);
	// A JPEG has none: it was laid on the background.
	return { files: made, format, facts: format === "jpeg" ? { ...facts, alpha: false } : facts };
}

function factsOf(frames: readonly Frame[]): Facts {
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

/**
 * The input's frames: an image's own, a sprite sheet's cells, or each image of a list as the next frame, all of the first
 * one's size.
 */
async function joined(
	{ input, delay, sheet }: ProcessJob["args"],
	load: (path: string) => Promise<Picture>,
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
		// Its cells play forever, unless the call says otherwise.
		return { ...picture, loop: 0, frames: frames.map(timed) };
	}
	if (sheet !== undefined) throw new ImageRefusal("a sheet is one image, not a list");
	let first: Picture | undefined;
	const frames: Frame[] = [];
	for (const path of input) {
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
