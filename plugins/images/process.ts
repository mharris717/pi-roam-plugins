// `process`: one or more images through a list of steps into one file. The files are read and written here; the pixels
// are the image thread's work (`process-job.ts`).
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { ProcessArgs, Processed } from "./args.ts";
import { readImage, targetAt, writeImage } from "./files.ts";
import type { RunImageJob } from "./image-threads.ts";
import { MAX_TOTAL_BYTES } from "./limits.ts";
import { ImageRefusal } from "./refusal.ts";

/** Where an `output` has a frame's number: each frame is a file of its own. */
const NUMBER = "{n}";

/** Runs one `process` call. */
export async function processImage(
	run: RunImageJob,
	env: ExecutionEnv,
	args: ProcessArgs,
	context: Context,
): Promise<Processed> {
	const { input, output, steps } = args;
	if (output === undefined) {
		if (typeof input !== "string" || steps !== undefined) {
			throw new ImageRefusal("name an output: only a single input without steps can be looked at without one");
		}
		const files = await filesOf(env, args, context);
		const { format, facts } = await run({ kind: "process", args, files }, context);
		return { format, ...facts, bytes: files.get(input)!.length };
	}
	const each = output.includes(NUMBER);
	// Checked before any work, so a refused call costs nothing; with a file for every frame, the first one's.
	const target = await targetAt(env, each ? numbered(output, 0) : output, args, context);
	const { format } = target;
	const files = await filesOf(env, args, context);
	const made = await run({ kind: "process", args, files, output: { format, each } }, context);
	// Every name is free before the first is written.
	const targets = each
		? await Promise.all(made.files.map((_, index) => targetAt(env, numbered(output, index), args, context)))
		: [target];
	let bytes = 0;
	for (const [index, one] of targets.entries()) {
		await writeImage(env, one, made.files[index]!, context);
		bytes += made.files[index]!.length;
	}
	const facts = { ...made.facts, format, bytes };
	return each ? { paths: targets.map(({ path }) => path), ...facts } : { path: target.path, ...facts };
}

/** Every file the call names, read once each. */
async function filesOf(
	env: ExecutionEnv,
	{ input, steps = [] }: ProcessArgs,
	context: Context,
): Promise<ReadonlyMap<string, Uint8Array>> {
	const layers = steps.flatMap((step) =>
		step.op === "composite" ? [step.image] : step.op === "mask" ? [step.mask] : [],
	);
	const files = new Map<string, Uint8Array>();
	let total = 0;
	for (const path of new Set([...(typeof input === "string" ? [input] : input), ...layers])) {
		const bytes = await readImage(env, path, context);
		total += bytes.length;
		if (total > MAX_TOTAL_BYTES) {
			throw new ImageRefusal(`the files are over ${MAX_TOTAL_BYTES / 1024 / 1024} MiB together`);
		}
		files.set(path, bytes);
	}
	return files;
}

/** `output` naming frame `index`: four digits, so names sort as the frames play. */
const numbered = (output: string, index: number) => output.replaceAll(NUMBER, String(index).padStart(4, "0"));
