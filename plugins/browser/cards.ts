// The agent tools' lines in the transcript: what each call does or did, and the name it was given, in place of the
// tool's full name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { BrowserKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { shownAddress } from "./shown-address.ts";

/** Each tool: its line's icon, its words once done and until then, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, MessageData, string?])[] = [
	["make", "tool", messages.message("cardMake"), messages.message("cardMakeNow"), "name"],
	["list-tabs", "read", messages.message("cardListTabs"), messages.message("cardListTabsNow")],
	["open", "read", messages.message("cardOpen"), messages.message("cardOpenNow"), "url"],
	["navigate", "read", messages.message("cardNavigate"), messages.message("cardNavigateNow"), "url"],
	["travel", "tool", messages.message("cardTravel"), messages.message("cardTravelNow")],
	["inspect", "read", messages.message("cardInspect"), messages.message("cardInspectNow")],
	["screenshot", "read", messages.message("cardScreenshot"), messages.message("cardScreenshotNow")],
	["wait-for", "read", messages.message("cardWaitFor"), messages.message("cardWaitForNow")],
	["console", "read", messages.message("cardConsole"), messages.message("cardConsoleNow")],
	["click", "tool", messages.message("cardClick"), messages.message("cardClickNow")],
	["hover", "tool", messages.message("cardHover"), messages.message("cardHoverNow")],
	["type", "tool", messages.message("cardType"), messages.message("cardTypeNow")],
	["press", "tool", messages.message("cardPress"), messages.message("cardPressNow")],
	["close", "tool", messages.message("cardClose"), messages.message("cardCloseNow")],
	["stop", "tool", messages.message("cardStop"), messages.message("cardStopNow")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, done, now, key] of CARDS) {
		const line = (call: CardCall, verb: MessageData): Label => {
			const object = named(call, key);
			return object === undefined ? { kind, verb } : { kind, verb, object };
		};
		toolCard(self, agentTool(BrowserKind.name, tool), {
			// Pi Roam asks for these words too while a call waits for a person.
			describe: (call) => line(call, call.status === "parked" ? now : done),
			running: (call) => line(call, now),
		});
	}
}

/**
 * What the call names in its argument `key`. A finished script's call keeps it as its `subject`: its arguments may be
 * cut.
 */
function named({ args, subject }: CardCall, key: string | undefined): string | undefined {
	if (key === undefined) return undefined;
	const value = subject?.[key] ?? (args.kind === "object" ? args.value[key] : undefined);
	if (typeof value !== "string" || value === "") return undefined;
	return key === "url" ? shownAddress(value) : value;
}
