// The agent tools' lines in the transcript: what each call did, in place of the tool's full name.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { DiagramKind } from "./contract.ts";
import { messages } from "./messages.ts";

const CARDS: readonly (readonly [string, Label["kind"], MessageData])[] = [
	["validate", "read", messages.message("cardValidate")],
	["inspect", "read", messages.message("cardInspect")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, verb] of CARDS) {
		toolCard(self, agentTool(DiagramKind.name, tool), { describe: () => ({ kind, verb }) });
	}
}
