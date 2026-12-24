// Web facet for `rcarmo.office`: the Office viewers of the File pane, the document tools' switches in Settings, and the
// tools' cards in the transcript.

import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { CheckRow } from "@earendil-works/pi-roam/v1/web";
import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { OFFICE_SWITCHES, OfficeToolsKind } from "./contract.ts";
import { DECK_VIEWER } from "./deck-viewer.tsx";
import { DOCUMENT_VIEWER } from "./document-viewer.tsx";
import { ADDED_TYPES } from "./formats.ts";
import { OfficeIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { SHEET_VIEWER } from "./sheet-viewer.tsx";
import { TABLE_VIEWER } from "./table-viewer.tsx";

/** Each tool's words while it runs and after, and what it does to the file. */
const CARDS = {
	inspect: { running: "cardInspecting", done: "cardInspected", kind: "read" },
	read: { running: "cardReading", done: "cardRead", kind: "read" },
	cells: { running: "cardReadingCells", done: "cardReadCells", kind: "read" },
	write_xlsx: { running: "cardWriting", done: "cardWrote", kind: "edit" },
	write_docx: { running: "cardWriting", done: "cardWrote", kind: "edit" },
} as const;

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	fileTypes(self, ADDED_TYPES);
	for (const viewer of [DOCUMENT_VIEWER, SHEET_VIEWER, TABLE_VIEWER, DECK_VIEWER]) fileViewer(self, viewer);
	switchesPage(self, OfficeToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: OfficeIcon,
		switches: OFFICE_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			inspect: { label: messages.message("toolInspect"), line: messages.message("toolInspectLine") },
			read: { label: messages.message("toolRead"), line: messages.message("toolReadLine") },
			cells: { label: messages.message("toolCells"), line: messages.message("toolCellsLine") },
			write_xlsx: { label: messages.message("toolWriteXlsx"), line: messages.message("toolWriteXlsxLine") },
			write_docx: { label: messages.message("toolWriteDocx"), line: messages.message("toolWriteDocxLine") },
		},
	});
	for (const tool of OFFICE_SWITCHES)
		toolCard(self, agentTool(OfficeToolsKind.name, tool), {
			describe: (call) => labelOf(call, tool, "done"),
			running: (call) => labelOf(call, tool, "running"),
			file: pathOf,
		});
});

/**
 * The path a call was given (the model's: unchecked here). A finished script's call keeps it apart, as its subject: a
 * document's text makes the arguments too long to keep whole.
 */
function pathOf({ args, subject }: CardCall): string | undefined {
	const path = subject?.path ?? (args.kind === "object" ? args.value.path : undefined);
	return typeof path === "string" ? path : undefined;
}

/** The words of a call of `tool` with its file's name, or without one what the tool does. */
function labelOf(call: CardCall, tool: keyof typeof CARDS, stage: "running" | "done"): Label {
	const { kind, [stage]: named } = CARDS[tool];
	const name = pathOf(call)?.split(/[\\/]/).at(-1);
	return name === undefined || name === ""
		? { kind, verb: messages.message(UNNAMED[kind][stage]) }
		: { kind, verb: messages.message(named, name), object: name };
}

const UNNAMED = {
	read: { running: "cardWorking", done: "cardWorked" },
	edit: { running: "cardMaking", done: "cardMade" },
} as const;
