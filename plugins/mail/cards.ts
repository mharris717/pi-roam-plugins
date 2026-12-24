// The agent tools' lines in the transcript: what each call does or did, and the name it was given, in place of the
// tool's full name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { MailboxKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, its words once done and until then, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, MessageData, string?])[] = [
	["list", "read", messages.message("cardList"), messages.message("cardListNow"), "query"],
	["read", "read", messages.message("cardRead"), messages.message("cardReadNow")],
	["set-status", "tool", messages.message("cardSetStatus"), messages.message("cardSetStatusNow")],
	["set-note", "tool", messages.message("cardSetNote"), messages.message("cardSetNoteNow")],
	["check", "tool", messages.message("cardCheck"), messages.message("cardCheckNow")],
	["folders", "read", messages.message("cardFolders"), messages.message("cardFoldersNow")],
	["search", "search", messages.message("cardSearch"), messages.message("cardSearchNow"), "query"],
	["fetch", "read", messages.message("cardFetch"), messages.message("cardFetchNow")],
	["flag", "tool", messages.message("cardFlag"), messages.message("cardFlagNow")],
	["move", "tool", messages.message("cardMove"), messages.message("cardMoveNow")],
	["import", "tool", messages.message("cardImport"), messages.message("cardImportNow"), "path"],
	["save-attachment", "file", messages.message("cardSaveAttachment"), messages.message("cardSaveAttachmentNow")],
	["outbox", "read", messages.message("cardOutbox"), messages.message("cardOutboxNow")],
	["create-draft", "edit", messages.message("cardCreateDraft"), messages.message("cardCreateDraftNow")],
	["change-draft", "edit", messages.message("cardChangeDraft"), messages.message("cardChangeDraftNow")],
	["ask-send", "tool", messages.message("cardAskSend"), messages.message("cardAskSendNow")],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, done, now, key] of CARDS) {
		const line = (call: CardCall, verb: MessageData): Label => {
			const object = named(call, key);
			return object === undefined ? { kind, verb } : { kind, verb, object };
		};
		toolCard(self, agentTool(MailboxKind.name, tool), {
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
