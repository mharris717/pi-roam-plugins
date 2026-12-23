// Server facet for `rcarmo.catalog`: extends `img-src` CSP so Pi Mosaic & Wire SVG icons render in plugin descriptions.
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { catalogPlugin } from "./plugin.ts";

export const CATALOG_ICONS_ORIGIN = "https://rcarmo.github.io";

export const CATALOG_ICONS_CSP: Readonly<Record<string, readonly string[]>> = {
	"img-src": [CATALOG_ICONS_ORIGIN],
};

export default defineFacet((host) => {
	contribute(host, catalogPlugin.id("icons-csp"), (self) => self.contribute(Http, { csp: CATALOG_ICONS_CSP }));
});
