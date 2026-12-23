// Server facet for `rcarmo.office`: the document tools' switches, and the Office files' types for downloads.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { OFFICE_SWITCHES, OfficeToolsKind } from "./contract.ts";
import { OFFICE_TYPES } from "./formats.ts";
import { officePlugin } from "./plugin.ts";

const OfficeSwitches = officePlugin.thingValue(OfficeToolsKind, "switches", switchesValue(OFFICE_SWITCHES));

export default defineFacet((host, self) => {
	serveToolSwitches(host, OfficeToolsKind, OFFICE_SWITCHES, OfficeSwitches);
	fileTypes(
		self,
		OFFICE_TYPES.map(({ extension, type }) => ({ extension, type })),
	);
});
