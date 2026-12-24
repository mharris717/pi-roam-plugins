// The agent tools' lines in the transcript: what each call does or did, in place of the
// tool's full name.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { LedgerKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, and its words once done and until then. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, MessageData])[] = [
	["read", "read", messages.message("cardRead"), messages.message("cardReadNow")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, done, now] of CARDS) {
		toolCard(self, agentTool(LedgerKind.name, tool), {
			// Pi Roam asks for these words too while a call waits for a person.
			describe: (call: CardCall) => ({ kind, verb: call.status === "parked" ? now : done }),
			running: () => ({ kind, verb: now }),
		});
	}
}
