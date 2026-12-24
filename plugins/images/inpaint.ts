// `inpaint`: a masked part of an image made anew by an image model, everything outside the mask untouched. The model
// gets the region around the mask (`region.ts`) and the mask as two pictures and the instruction; its answer is fitted
// to the region and laid back through the softened mask (`inpaint-job.ts`). Called through the harness's `Models` with
// the session's own model provider, as `generate_images` is. Paid: every refusal that needs no model comes before the
// call.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv, ImageContent, Models, Usage } from "@earendil-works/pi-roam/v1/worker";
import type { TypedModelAccess } from "@earendil-works/pi-roam/v1/worker/providers";
import type { InpaintArgs, Inpainted } from "./args.ts";
import { readImage, targetAt, writeImage } from "./files.ts";
import type { RunImageJob } from "./image-threads.ts";
import { ImageRefusal } from "./refusal.ts";

/** Runs one `inpaint` call; `usage` is the model's, for the harness to count. */
export async function inpaintImage(
	run: RunImageJob,
	env: ExecutionEnv,
	{ typed, models }: { readonly typed: TypedModelAccess; readonly models: Pick<Models, "generateImages"> },
	args: InpaintArgs,
	context: Context,
): Promise<{ readonly answer: Inpainted; readonly usage?: Usage }> {
	const target = await targetAt(env, args.output, args, context);
	const image = { path: args.image, bytes: await readImage(env, args.image, context) };
	const mask = { path: args.mask, bytes: await readImage(env, args.mask, context) };
	const model = await imageModel(typed, args, context);
	const found = await run(
		{ kind: "region", image, mask, ...(args.padding === undefined ? {} : { padding: args.padding }) },
		context,
	);
	const { region } = found;
	const result = await models.generateImages(
		model,
		{ input: [{ type: "text", text: instruction(args.prompt) }, png(found.picture), png(found.mask)] },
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
	const laid = await run(
		{
			kind: "lay",
			image,
			mask,
			answer: Buffer.from(made.data, "base64"),
			region,
			feather: args.feather ?? found.feather,
			format: target.format,
			...(args.quality === undefined ? {} : { quality: args.quality }),
		},
		context,
	);
	await writeImage(env, target, laid.file, context);
	const { x, y, width, height } = region;
	return {
		answer: {
			stopReason: "stop",
			path: target.path,
			width: laid.width,
			height: laid.height,
			bytes: laid.file.length,
			region: { x, y, width, height },
		},
		...usage,
	};
}

const png = (bytes: Uint8Array): ImageContent => ({
	type: "image",
	data: Buffer.from(bytes).toString("base64"),
	mimeType: "image/png",
});

/** The image model the call names; refused when it takes no pictures. */
async function imageModel(
	typed: TypedModelAccess,
	{ provider, model }: Pick<InpaintArgs, "provider" | "model">,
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
