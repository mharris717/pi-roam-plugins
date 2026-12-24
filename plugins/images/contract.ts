// The image tools kind (`rcarmo.images.tools`): one switch per agent tool, seeded in Pi with every tool on. Read shows
// the switches, Use gives the agents those switched on, Edit flips them (people at Editor, agents at Admin).
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { imagesPlugin } from "./plugin.ts";

/** The switches in the order Settings shows them: each the last part of its tool's name. */
export const IMAGE_SWITCHES = ["help", "process", "inpaint"] as const;

/** The image tools: `rcarmo__images__tools__help`, `__process` and `__inpaint`. */
export const ImageToolsKind = imagesPlugin.thing("tools", toolSwitches(IMAGE_SWITCHES, "Image tools"));

/** The file extensions the gallery shows and `process` reads. */
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"] as const;

/** Whether file `name` is an image by its extension. */
export function isImageName(name: string): boolean {
	const dot = name.lastIndexOf(".");
	return dot > 0 && (IMAGE_EXTENSIONS as readonly string[]).includes(name.slice(dot + 1).toLowerCase());
}
