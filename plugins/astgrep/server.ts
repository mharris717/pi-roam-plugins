// Server facet for `rcarmo.astgrep`: the code tools kind's switches, a value per thing.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { CODE_SWITCHES, CodeToolsKind } from "./contract.ts";
import { astgrepPlugin } from "./plugin.ts";

const CodeSwitches = astgrepPlugin.thingValue(CodeToolsKind, "switches", switchesValue(CODE_SWITCHES));

export default defineFacet((host) => {
	serveToolSwitches(host, CodeToolsKind, CODE_SWITCHES, CodeSwitches);
});
