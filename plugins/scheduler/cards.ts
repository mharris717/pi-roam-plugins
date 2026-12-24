// The agent tools' lines in the transcript: what each call did, and the name it was given, in place of the tool's full
// name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { TaskKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, its words, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, string | undefined])[] = [
	["list", "read", messages.message("cardList"), undefined],
	["make", "tool", messages.message("cardMake"), "name"],
	["update", "edit", messages.message("cardUpdate"), "name"],
	["pause", "tool", messages.message("cardPause"), undefined],
	["resume", "tool", messages.message("cardResume"), undefined],
	["run-now", "tool", messages.message("cardRunNow"), undefined],
	["runs", "read", messages.message("cardRuns"), undefined],
	["remove", "tool", messages.message("cardRemove"), undefined],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, verb, key] of CARDS) {
		toolCard(self, agentTool(TaskKind.name, tool), {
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
	return typeof value === "string" && value !== "" ? value : undefined;
}
