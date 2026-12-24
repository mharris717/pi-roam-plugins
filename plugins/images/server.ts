// Server facet for `rcarmo.images`: the image tools' switches, a value per thing.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { IMAGE_SWITCHES, ImageToolsKind } from "./contract.ts";
import { imagesPlugin } from "./plugin.ts";

const ImageSwitches = imagesPlugin.thingValue(ImageToolsKind, "switches", switchesValue(IMAGE_SWITCHES));

export default defineFacet((host) => {
	serveToolSwitches(host, ImageToolsKind, IMAGE_SWITCHES, ImageSwitches);
});
