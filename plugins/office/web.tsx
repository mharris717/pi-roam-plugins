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
import { OFFICE_TYPES } from "./formats.ts";
import { OfficeIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { SHEET_VIEWER } from "./sheet-viewer.tsx";

/** Each tool's words while it runs and after. */
const CARDS = {
	inspect: { running: "cardInspecting", done: "cardInspected" },
	read: { running: "cardReading", done: "cardRead" },
	cells: { running: "cardReadingCells", done: "cardReadCells" },
} as const;

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	fileTypes(
		self,
		OFFICE_TYPES.map(({ extension, type }) => ({ extension, type })),
	);
	for (const viewer of [DOCUMENT_VIEWER, SHEET_VIEWER, DECK_VIEWER]) fileViewer(self, viewer);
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
		},
	});
	for (const tool of OFFICE_SWITCHES)
		toolCard(self, agentTool(OfficeToolsKind.name, tool), {
			describe: (call) => labelOf(call, CARDS[tool].done, "cardWorked"),
			running: (call) => labelOf(call, CARDS[tool].running, "cardWorking"),
			file: pathOf,
		});
});

/** The path a call was given (the model's: unchecked here). */
function pathOf({ args }: CardCall): string | undefined {
	const path = args.kind === "object" ? args.value.path : undefined;
	return typeof path === "string" ? path : undefined;
}

/** A call's words `named` with its file's name, or `unnamed` without one. */
function labelOf(
	call: CardCall,
	named: (typeof CARDS)[keyof typeof CARDS]["running" | "done"],
	unnamed: "cardWorking" | "cardWorked",
): Label {
	const name = pathOf(call)?.split(/[\\/]/).at(-1);
	return name === undefined || name === ""
		? { kind: "read", verb: messages.message(unnamed) }
		: { kind: "read", verb: messages.message(named, name), object: name };
}
