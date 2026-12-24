// Server facet for `rcarmo.browser`: the managed browser and the remote display kinds, each with its live socket.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveBrowserKind } from "./browser-kind.ts";
import { serveDisplayKind } from "./display-kind.ts";

export default defineFacet((host) => {
	serveBrowserKind(host);
	serveDisplayKind(host);
});
