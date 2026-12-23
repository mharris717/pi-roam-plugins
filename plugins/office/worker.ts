// Worker facet for `rcarmo.office`: the agents' document tools. Each reads a file through the conversation's
// environment, as its other file tools do, and changes nothing.

import {
	agentKind,
	agentTool,
	type Context,
	defineFacet,
	described,
	int,
	invalid,
	obj,
	opt,
	str,
} from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { OFFICE_SWITCHES, OfficeToolsKind } from "./contract.ts";
import { Inspected, inspect, ReadText, readCells, readText, SheetCells } from "./extract.ts";
import { DocumentFailure } from "./failure.ts";
import { FILE_MAX } from "./formats.ts";

/** The most characters of a sheet's name: Excel's own limit is 31, other writers go past it. */
const SHEET_NAME_MAX = 255;

const path = described(str({ min: 1, max: 4096 }), "The file, full or relative to where you work.");

const inspectTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "inspect"),
	description:
		"Outlines a DOCX, XLSX, PPTX or PDF file: its title, author and dates, and a document's headings, a workbook's " +
		"sheets with the cells they use, a deck's slides, or a PDF's pages, bookmarks and form fields.",
	parameters: obj({ path }),
	structuredOutputSchema: Inspected,
	replay: "safe",
	execute: async ({ path }, api, context) =>
		answered(await inspect(await bytesAt(api.env, path, context)).catch(refuse)),
});

const readTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "read"),
	description:
		"Reads a DOCX, XLSX, PPTX or PDF file as Markdown: headings, lists, tables, links, footnotes, comments, speaker " +
		"notes and charts' data. A long text comes in `parts` of at most 30,000 characters.",
	parameters: obj({
		path,
		from: opt(described(int({ min: 1 }), "The first page (PDF) or slide (PPTX).")),
		to: opt(described(int({ min: 1 }), "The last page (PDF) or slide (PPTX).")),
		sheet: opt(described(str({ min: 1, max: SHEET_NAME_MAX }), "Only this sheet (XLSX).")),
		part: opt(described(int({ min: 1 }), "The part of the text, 1 when left out.")),
	}),
	structuredOutputSchema: ReadText,
	replay: "safe",
	execute: async ({ path, ...options }, api, context) =>
		answered(await readText(await bytesAt(api.env, path, context), options).catch(refuse)),
});

const cellsTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "cells"),
	description:
		"Reads cells of an XLSX file as values to compute with: numbers, texts, booleans, and dates as ISO text, with the " +
		"formulas behind them. At most 5,000 cells at once; `more` is the range that goes on.",
	parameters: obj({
		path,
		sheet: opt(described(str({ min: 1, max: SHEET_NAME_MAX }), "The sheet's name; the first shown when left out.")),
		range: opt(described(str({ min: 2, max: 40 }), "Such as A1:F200; all the sheet uses when left out.")),
	}),
	structuredOutputSchema: SheetCells,
	replay: "safe",
	execute: async ({ path, ...options }, api, context) =>
		answered(await readCells(await bytesAt(api.env, path, context), options).catch(refuse)),
});

export default defineFacet((_host, self) => {
	switchedTools(self, OfficeToolsKind, [inspectTool, readTool, cellsTool]);
	switchesTools(self, OfficeToolsKind, {
		description: "Word, Excel, PowerPoint and PDF files: their outline, their text as Markdown, a workbook's cells.",
		instructions:
			"These only read: DOCX, XLSX, PPTX, their macro-enabled and template forms, and PDF. Start with inspect for a " +
			"file you don't know, then read the pages, slides or sheet you need; use cells to compute. " +
			`Scanned PDF pages hold no text. Names: tools.${agentKind(OfficeToolsKind.name)}__read({ path }).`,
		names: OFFICE_SWITCHES,
		seed: "Office",
	});
});

/** The bytes of file `path` as the conversation's tools read it, at most `FILE_MAX`. */
async function bytesAt(env: ExecutionEnv | undefined, path: string, context: Context): Promise<Uint8Array> {
	if (env === undefined) throw invalid("args", "office: there is no machine here to read files on");
	const opened = await env.openBinaryReader(path, undefined, context);
	if (!opened.ok) throw invalid("args", `office: ${path} can't be read: ${opened.error.message}`);
	const reader = opened.value;
	try {
		const info = await reader.info(context);
		if (!info.ok) throw invalid("args", `office: ${path} can't be read: ${info.error.message}`);
		const { size } = info.value;
		if (size > FILE_MAX) throw invalid("args", `office: ${path} is too large: ${size} bytes, at most ${FILE_MAX}`);
		const bytes = await reader.read(0, size, context);
		if (!bytes.ok) throw invalid("args", `office: ${path} can't be read: ${bytes.error.message}`);
		return bytes.value;
	} finally {
		await reader.close(context);
	}
}

/** A document that can't be read, as the tool's refusal. */
function refuse(error: unknown): never {
	throw error instanceof DocumentFailure ? invalid("args", `office: ${error.message}`) : error;
}
