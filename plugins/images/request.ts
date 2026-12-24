// The message "Send to Pi" makes: the picture and its mask as file mentions, the person's words, and what to do with
// them, for the agent to pick the image model and call `inpaint`.
import { agentTool, lastName, obj, parentPath, str } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { defineMentionType, mentionPart } from "@earendil-works/pi-roam/v1/mentions";
import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { ImageToolsKind } from "./contract.ts";

/** Files' own mention type (`pi.files.file`), by its name on the wire: its contract doesn't export it. */
const FileMention = defineMentionType("pi.files.file", obj({ machine: MachineId, path: str({ min: 1, max: 4096 }) }));

/** A name without its extension. */
export function stemOf(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(0, dot) : name;
}

/** The message's parts. */
export function inpaintRequest({
	machine,
	image,
	mask,
	prompt,
}: {
	readonly machine: MachineId;
	/** The picture's full path. */
	readonly image: string;
	/** The uploaded mask's full path. */
	readonly mask: string;
	readonly prompt: string;
}): SendPart[] {
	const name = lastName(image);
	const target = `${stemOf(name)}-edit.png`;
	const folder = parentPath(image) ?? "/";
	return [
		"Edit part of ",
		mentionPart(FileMention, { machine, path: image }, name),
		`: ${prompt.trim()}\n\nThe part to change is white in the mask `,
		mentionPart(FileMention, { machine, path: mask }, lastName(mask)),
		`. Use ${agentTool(ImageToolsKind.name, "inpaint")} with an image model that takes pictures, and write the ` +
			`result as ${target} in ${folder}. Keep the original: if that name is taken, use the next free one.`,
	];
}
