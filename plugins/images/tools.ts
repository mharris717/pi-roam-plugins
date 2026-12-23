// The image tools behind code mode, named under their kind: `help`, `process` and `inpaint`. Each works through the
// call's own environment (the machine the conversation works on), as the coding tools do.
import { agentTool, type JsonObject, obj, PluginError, str } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { TypedModelAccess } from "@earendil-works/pi-roam/v1/worker/providers";
import { ImageToolsKind } from "./contract.ts";
import type { ImageEngine } from "./engine.ts";
import { HELP } from "./help.ts";
import { InpaintArgs, Inpainted, inpaintImage } from "./inpaint.ts";
import { imagesPlugin } from "./plugin.ts";
import { ProcessArgs, Processed, processImage } from "./process.ts";

/** What the tools read of the session: the engine, and its image models (`undefined` until the providers are up). */
export type ImageToolsSource = {
	readonly engine: ImageEngine;
	readonly typed: () => TypedModelAccess | undefined;
};

const HELP_TOOL = agentTool(ImageToolsKind.name, "help");

export function imageTools({ engine, typed }: ImageToolsSource): readonly CodeModeTool[] {
	return [
		defineTool({
			name: HELP_TOOL,
			description:
				"How to use the image tools, whole: every step of `process`, `inpaint`, formats, limits and examples. Read it once before the first call.",
			parameters: obj({}),
			structuredOutputSchema: str(),
			replay: "safe",
			execute: async () => answered(HELP),
		}),
		defineTool({
			name: agentTool(ImageToolsKind.name, "process"),
			description:
				"Resizes, crops, trims, rotates, composites, labels, recolours, sharpens and converts images on the " +
				"conversation's machine, draws SVG, and makes and splits animated GIFs, the same on every host (no " +
				"ImageMagick needed there). Reads JPEG, PNG, WebP, GIF, AVIF and SVG from `input`, runs `steps` in order " +
				"and writes `output`, its format by its extension; without `output` it only answers what the image is. An " +
				`existing file is refused without \`overwrite: true\`. ${HELP_TOOL} lists the steps and options. Answers ` +
				"`{ path, format, width, height, frames, duration?, alpha, bytes }`.",
			parameters: ProcessArgs,
			structuredOutputSchema: Processed,
			// The transcript's line names the image: a list of frames has no single one.
			subject: ({ input }): JsonObject => (typeof input === "string" ? { path: input } : {}),
			execute: async (args, api, context) => answered(await processImage(engine, machine(api.env), args, context)),
		}),
		defineTool({
			name: agentTool(ImageToolsKind.name, "inpaint"),
			description:
				"Has an image model (`provider`, `model`, from the model tools' `models` with type `image`) redraw the part " +
				"of `image` that `mask` marks white, as `prompt` says, and writes the result to `output`; what the mask " +
				"leaves black keeps its pixels. An existing file is refused without `overwrite: true`. Paid, and can take " +
				"minutes (`timeout_ms`). Answers `{ stopReason, errorMessage?, path, width, height, bytes, region }`: a " +
				"provider's error is no throw, so check `stopReason`.",
			parameters: InpaintArgs,
			structuredOutputSchema: Inpainted,
			subject: ({ image }) => ({ path: image }),
			execute: async (args, api, context) => {
				const env = machine(api.env);
				const models = typed();
				if (models === undefined) {
					throw new PluginError(imagesPlugin.id("no-models"), "images: the session's models are not loaded here");
				}
				const { answer, usage } = await inpaintImage(
					engine,
					env,
					{ typed: models, models: api.models },
					args,
					context,
				);
				return { ...answered(answer), ...(usage === undefined ? {} : { usage }) };
			},
		}),
	];
}

/** The call's machine; refused where the conversation works on none. */
function machine(env: ExecutionEnv | undefined): ExecutionEnv {
	if (env !== undefined) return env;
	throw new PluginError(
		imagesPlugin.id("no-machine"),
		"images: the image tools work on files of the machine the conversation works on, and it works on none",
	);
}
