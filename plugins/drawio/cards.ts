// The agent tools' lines in the transcript: what each call does or did, in place of the
// tool's full name.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { DiagramKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, and its words once done and until then. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, MessageData])[] = [
	["validate", "read", messages.message("cardValidate"), messages.message("cardValidateNow")],
	["inspect", "read", messages.message("cardInspect"), messages.message("cardInspectNow")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, done, now] of CARDS) {
		toolCard(self, agentTool(DiagramKind.name, tool), {
			// Pi Roam asks for these words too while a call waits for a person.
			describe: (call: CardCall) => ({ kind, verb: call.status === "parked" ? now : done }),
			running: () => ({ kind, verb: now }),
		});
	}
}
