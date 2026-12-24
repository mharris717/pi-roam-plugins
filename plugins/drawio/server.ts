// Server facet for `rcarmo.drawio`: the diagram tools' switches, the draw.io editor's files, and the page CSP that lets
// the File pane frame them. Diagrams are read and written through Pi Roam's own `Files`, never here.

import { pluginFile } from "@earendil-works/chord/plugins";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { DIAGRAM_SWITCHES, DiagramKind } from "./contract.ts";
import { editorRoutes } from "./editor-route.ts";
import { DIAGRAM_TYPES } from "./own.ts";
import { drawioPlugin } from "./plugin.ts";
import { Zip } from "./zip.ts";

/** The diagram tools' switches, a value per thing. */
const DiagramSwitches = drawioPlugin.thingValue(DiagramKind, "switches", switchesValue(DIAGRAM_SWITCHES));

export default defineFacet((host, self) => {
	serveToolSwitches(host, DiagramKind, DIAGRAM_SWITCHES, DiagramSwitches);
	fileTypes(self, DIAGRAM_TYPES);
	contribute(host, drawioPlugin.id("editor"), (part) => {
		const routes = editorRoutes(new Zip(pluginFile("vendor/drawio/editor.zip")));
		part.contribute(Http, { csp: { "frame-src": ["'self'"] }, routes });
	});
});
