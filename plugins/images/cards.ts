// The image tools' lines in the transcript: each call's words while it runs and after, naming the file it works on.
import { agentTool, lastName } from "@earendil-works/pi-roam/v1";
import type { CardCall, Label, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ImageToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The image tools' cards, by tool name. */
export const IMAGE_CARDS: readonly { readonly tool: string; readonly card: ToolCard }[] = [
	{
		tool: agentTool(ImageToolsKind.name, "help"),
		card: {
			describe: () => ({ kind: "tool", verb: messages.message("cardHelped") }),
			running: () => ({ kind: "tool", verb: messages.message("cardHelping") }),
		},
	},
	{
		tool: agentTool(ImageToolsKind.name, "process"),
		card: {
			describe: (call) => named(call, "input", "cardProcessed"),
			running: (call) => named(call, "input", "cardProcessing"),
		},
	},
	{
		tool: agentTool(ImageToolsKind.name, "inpaint"),
		card: {
			describe: (call) => named(call, "image", "cardInpainted"),
			running: (call) => named(call, "image", "cardInpainting"),
		},
	},
];

type Verb = "cardProcessed" | "cardProcessing" | "cardInpainted" | "cardInpainting";

/**
 * `verb` naming the file the call works on: what the tool kept (`subject`), else argument `key`; its words without one
 * where there is no single file.
 */
function named(call: CardCall, key: string, verb: Verb): Label {
	const value = call.subject?.path ?? (call.args.kind === "object" ? call.args.value[key] : undefined);
	if (typeof value !== "string") return { kind: "tool", verb: messages.message(`${verb}Nothing`) };
	const name = lastName(value) || value;
	return { kind: "tool", verb: messages.message(verb, name), object: name };
}
