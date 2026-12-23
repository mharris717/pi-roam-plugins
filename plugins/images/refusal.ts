// What the image tools refuse, in words the agent can act on.
import { PluginError } from "@earendil-works/pi-roam/v1";
import { imagesPlugin } from "./plugin.ts";

/** A refused call: `rcarmo.images.refused` with why. */
export class ImageRefusal extends PluginError {
	constructor(why: string) {
		super(imagesPlugin.id("refused"), `images: ${why}`);
	}
}
