// Worker facet for `rcarmo.images`: the agents' image tools, given through the image tools thing in effect, each while
// its switch is on, with the kind's own make, config and switch.
import { createRequire } from "node:module";
import { pluginFile } from "@earendil-works/chord/plugins";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { TypedModels } from "@earendil-works/pi-roam/v1/worker/providers";
import { IMAGE_SWITCHES, ImageToolsKind } from "./contract.ts";
import { ImageEngine } from "./engine.ts";
import { imagesPlugin } from "./plugin.ts";
import { imageTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, ImageToolsKind, {
		description:
			"Image files: resize, crop, convert, composite, mask, draw SVG, make GIFs, and redraw a masked region with an image model.",
		names: IMAGE_SWITCHES,
		seed: "Image tools",
	});
	// The tools read a registry, which only an object's `self` can: they come from a host-lifetime object of their own.
	contribute(host, imagesPlugin.id("agent"), (part) => {
		const typed = part.registry(TypedModels);
		// The WebAssembly modules and fonts are files of the plugin's npm dependencies, found as Node finds them from here.
		const { resolve } = createRequire(pluginFile("package.json"));
		switchedTools(part, ImageToolsKind, imageTools({ engine: new ImageEngine(resolve), typed: () => typed.value }));
	});
});
