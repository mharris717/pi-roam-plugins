// The agent tools' lines in the transcript: what each call does or did, in place of the
// tool's full name. Never what it answered.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { VaultKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, and its words once done and until then. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, MessageData])[] = [
	["search", "read", messages.message("cardSearched"), messages.message("cardSearchedNow")],
	["entry", "read", messages.message("cardRead"), messages.message("cardReadNow")],
	["code", "read", messages.message("cardCode"), messages.message("cardCodeNow")],
	["inspect-key", "read", messages.message("cardKey"), messages.message("cardKeyNow")],
	["reveal", "read", messages.message("cardRevealed"), messages.message("cardRevealedNow")],
	["audit", "read", messages.message("cardAudited"), messages.message("cardAuditedNow")],
	["create", "read", messages.message("cardCreated"), messages.message("cardCreatedNow")],
	["create-key", "read", messages.message("cardKeyMade"), messages.message("cardKeyMadeNow")],
	["rotate", "read", messages.message("cardRotated"), messages.message("cardRotatedNow")],
	["help", "read", messages.message("cardGuide"), messages.message("cardGuideNow")],
	["guide", "read", messages.message("cardGuide"), messages.message("cardGuideNow")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, done, now] of CARDS) {
		toolCard(self, agentTool(VaultKind.name, tool), {
			// Pi Roam asks for these words too while a call waits for a person.
			describe: (call: CardCall) => ({ kind, verb: call.status === "parked" ? now : done }),
			running: () => ({ kind, verb: now }),
		});
	}
}
