// Worker facet for `rcarmo.astgrep`: gives a session's agents the code tools in the namespace `rcarmo__astgrep__code`,
// each while its switch is on, beside the kind's own make, config and switch.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { CODE_SWITCHES, CodeToolsKind } from "./contract.ts";
import { CODE_DESCRIPTION, CODE_INSTRUCTIONS, codeTools } from "./tools.ts";

export default defineFacet((_host, self) => {
	switchedTools(self, CodeToolsKind, codeTools());
	switchesTools(self, CodeToolsKind, {
		description: CODE_DESCRIPTION,
		instructions: CODE_INSTRUCTIONS,
		names: CODE_SWITCHES,
		seed: "AST-Grep",
	});
});
