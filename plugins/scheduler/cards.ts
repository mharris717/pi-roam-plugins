// The agent tools' lines in the transcript: what each call does or did, and the name it was given, in place of the
// tool's full name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { TaskKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, its words once done and until then, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, MessageData, string?])[] = [
	["list", "read", messages.message("cardList"), messages.message("cardListNow")],
	["make", "tool", messages.message("cardMake"), messages.message("cardMakeNow"), "name"],
	["update", "edit", messages.message("cardUpdate"), messages.message("cardUpdateNow")],
	["pause", "tool", messages.message("cardPause"), messages.message("cardPauseNow")],
	["resume", "tool", messages.message("cardResume"), messages.message("cardResumeNow")],
	["run-now", "tool", messages.message("cardRunNow"), messages.message("cardRunningNow")],
	["runs", "read", messages.message("cardRuns"), messages.message("cardRunsNow")],
	["remove", "tool", messages.message("cardRemove"), messages.message("cardRemoveNow")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, done, now, key] of CARDS) {
		const line = (call: CardCall, verb: MessageData): Label => {
			const object = named(call, key);
			return object === undefined ? { kind, verb } : { kind, verb, object };
		};
		toolCard(self, agentTool(TaskKind.name, tool), {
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
	return typeof value === "string" && value !== "" ? value : undefined;
}
