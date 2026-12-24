// The agent tools' lines in the transcript: what each call did, and the name it was given, in place of the tool's full
// name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { MailboxKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, its words, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, string | undefined])[] = [
	["list", "read", messages.message("cardList"), "query"],
	["read", "read", messages.message("cardRead"), undefined],
	["set-status", "tool", messages.message("cardSetStatus"), "status"],
	["set-note", "tool", messages.message("cardSetNote"), undefined],
	["check", "tool", messages.message("cardCheck"), undefined],
	["folders", "read", messages.message("cardFolders"), undefined],
	["search", "search", messages.message("cardSearch"), "query"],
	["fetch", "read", messages.message("cardFetch"), undefined],
	["flag", "tool", messages.message("cardFlag"), undefined],
	["move", "tool", messages.message("cardMove"), "folder"],
	["import", "tool", messages.message("cardImport"), "path"],
	["save-attachment", "file", messages.message("cardSaveAttachment"), undefined],
	["outbox", "read", messages.message("cardOutbox"), undefined],
	["create-draft", "edit", messages.message("cardCreateDraft"), undefined],
	["change-draft", "edit", messages.message("cardChangeDraft"), undefined],
	["ask-send", "tool", messages.message("cardAskSend"), undefined],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, verb, key] of CARDS) {
		toolCard(self, agentTool(MailboxKind.name, tool), {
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
