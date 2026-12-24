// The agent tools' lines in the transcript: what each call did, and the name it was given, in place of the tool's full
// name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { BrowserKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, its words, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, string | undefined])[] = [
	["make", "tool", messages.message("cardMake"), "name"],
	["list-tabs", "read", messages.message("cardListTabs"), undefined],
	["open", "read", messages.message("cardOpen"), "url"],
	["navigate", "read", messages.message("cardNavigate"), "url"],
	["travel", "tool", messages.message("cardTravel"), "to"],
	["inspect", "read", messages.message("cardInspect"), undefined],
	["screenshot", "read", messages.message("cardScreenshot"), undefined],
	["wait-for", "read", messages.message("cardWaitFor"), undefined],
	["console", "read", messages.message("cardConsole"), undefined],
	["click", "tool", messages.message("cardClick"), undefined],
	["hover", "tool", messages.message("cardHover"), undefined],
	["type", "tool", messages.message("cardType"), undefined],
	["press", "tool", messages.message("cardPress"), undefined],
	["close", "tool", messages.message("cardClose"), undefined],
	["stop", "tool", messages.message("cardStop"), undefined],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, verb, key] of CARDS) {
		toolCard(self, agentTool(BrowserKind.name, tool), {
			describe: (call) => {
				const object = named(call, key);
				return object === undefined ? { kind, verb } : { kind, verb, object };
			},
		});
	}
}

/** What the call names, when it names one thing in its argument `key`. */
function named(call: CardCall, key: string | undefined): string | undefined {
	const value = key === undefined || call.args.kind !== "object" ? undefined : call.args.value[key];
	if (typeof value !== "string") return undefined;
	// An address without its user, query and fragment: they may hold a sign-in.
	return value.replace(/[?#].*$/s, "").replace(/^(\w+:\/\/)[^/]*@/, "$1") || undefined;
}
