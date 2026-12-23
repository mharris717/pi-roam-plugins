// Server facet for `rcarmo.drawio`: the diagram tools' switches, the editor's address, and the page CSP that lets the
// File pane frame that one origin. Files are read and written through Pi Roam's own `Files`, never here.

import {
	allow,
	BACKGROUND_CONTEXT,
	constant,
	contribute,
	defineFacet,
	deny,
	reportWarning,
} from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { DIAGRAM_SWITCHES, DiagramKind, EditorSource } from "./contract.ts";
import { DEFAULT_EDITOR_URL, EDITOR_URL_VARIABLE, editorUrl } from "./editor-url.ts";
import { DIAGRAM_TYPES } from "./own.ts";
import { drawioPlugin } from "./plugin.ts";

/** The diagram tools' switches, a value per thing. */
const DiagramSwitches = drawioPlugin.thingValue(DiagramKind, "switches", switchesValue(DIAGRAM_SWITCHES));

export default defineFacet((host, self) => {
	const configured = editorUrl(process.env[EDITOR_URL_VARIABLE]);
	if (configured === undefined)
		reportWarning(
			`drawio: ${EDITOR_URL_VARIABLE} is no http(s) address; using ${DEFAULT_EDITOR_URL}`,
			BACKGROUND_CONTEXT,
		);
	const url = configured ?? DEFAULT_EDITOR_URL;
	serveToolSwitches(host, DiagramKind, DIAGRAM_SWITCHES, DiagramSwitches);
	fileTypes(self, DIAGRAM_TYPES);
	contribute(host, drawioPlugin.id("frame"), (part) => {
		part.contribute(Http, { csp: { "frame-src": [new URL(url).origin] } });
	});
	host.serve(EditorSource, () => ({ url: constant(url) }), {
		admit: (_params, principal) =>
			constant(principal.kind === "person" ? allow({}) : deny("drawio: the editor is a person's")),
	});
});
