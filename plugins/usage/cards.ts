// The agent tools' lines in the transcript: what each call did, in place of the tool's full name.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { LedgerKind } from "./contract.ts";
import { messages } from "./messages.ts";

const CARDS: readonly (readonly [string, Label["kind"], MessageData])[] = [
	["read", "read", messages.message("cardRead")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, verb] of CARDS) {
		toolCard(self, agentTool(LedgerKind.name, tool), { describe: () => ({ kind, verb }) });
	}
}
