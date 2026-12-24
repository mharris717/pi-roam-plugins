// The Draw.io plugin on the page: the File pane's diagram viewer, the diagram files' type, the tools' Settings and texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { CheckRow } from "@earendil-works/pi-roam/v1/web";
import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { toolCards } from "./cards.ts";
import { DIAGRAM_SWITCHES, DiagramKind } from "./contract.ts";
import { DrawioIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { DIAGRAM_TYPES } from "./own.ts";
import { drawioPlugin } from "./plugin.ts";
import { DiagramViewer } from "./viewer.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	toolCards(self);
	fileTypes(self, DIAGRAM_TYPES);
	fileViewer(self, {
		viewer: drawioPlugin.id("diagram"),
		title: messages.message("viewer"),
		extensions: ["drawio", "dio"],
		holds: "text",
		component: DiagramViewer,
	});
	// A viewer is found by a name's last extension, so `.drawio.svg` is `svg`. One without a diagram shows as a picture:
	// its choice in the viewers menu is named for both.
	fileViewer(self, {
		viewer: drawioPlugin.id("drawing"),
		title: messages.message("drawing"),
		extensions: ["svg"],
		holds: "text",
		component: DiagramViewer,
	});
	switchesPage(self, DiagramKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: DrawioIcon,
		switches: DIAGRAM_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			validate: { label: messages.message("toolValidate") },
			inspect: { label: messages.message("toolInspect") },
		},
	});
});
