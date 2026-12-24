// Worker facet for `rcarmo.office`: the agents' document tools. Each works on files through the conversation's
// environment, as its other file tools do. Three read and change nothing; two write a new file, and replace one that is
// there only when the call says so.

import {
	agentKind,
	agentTool,
	arr,
	bool,
	type Context,
	defineFacet,
	described,
	int,
	invalid,
	nul,
	obj,
	oneOf,
	opt,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { OFFICE_SWITCHES, OfficeToolsKind } from "./contract.ts";
import { Inspected, inspect, ReadText, readCells, readText, SheetCells } from "./extract.ts";
import { DocumentFailure } from "./failure.ts";
import { FILE_MAX } from "./formats.ts";
import { type PictureToWrite, pictureFrom, picturesIn, writeDocument } from "./write-docx.ts";
import { NotWritable, SheetToWrite, writeWorkbook } from "./write-xlsx.ts";

/** The most characters of a sheet's name: Excel's own limit is 31, other writers go past it. */
const SHEET_NAME_MAX = 255;
/** The most characters of a document written from Markdown, and the most pictures put in it. */
const MARKDOWN_MAX = 4_000_000;
const PICTURES_MAX = 200;

const path = described(str({ min: 1, max: 4096 }), "The file, full or relative to where you work.");

const inspectTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "inspect"),
	description:
		"Outlines a DOCX, XLSX, ODS, CSV, PPTX or PDF file: its title, author and dates, and a document's headings, a workbook's " +
		"sheets with the cells they use, a deck's slides, or a PDF's pages, bookmarks and form fields.",
	parameters: obj({ path }),
	structuredOutputSchema: Inspected,
	replay: "safe",
	subject: ({ path }) => ({ path }),
	execute: async ({ path }, api, context) =>
		answered(await inspect(await bytesAt(api.env, path, context), path, context.abortSignal).catch(refuse)),
});

const readTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "read"),
	description:
		"Reads a DOCX, XLSX, ODS, CSV, PPTX or PDF file as Markdown: headings, lists, tables, links, footnotes, comments, speaker " +
		"notes and charts' data. A long text comes in `parts` of at most 30,000 characters.",
	parameters: obj({
		path,
		from: opt(described(int({ min: 1 }), "The first page (PDF) or slide (PPTX).")),
		to: opt(described(int({ min: 1 }), "The last page (PDF) or slide (PPTX).")),
		sheet: opt(described(str({ min: 1, max: SHEET_NAME_MAX }), "Only this sheet (XLSX, ODS).")),
		part: opt(described(int({ min: 1 }), "The part of the text, 1 when left out.")),
	}),
	structuredOutputSchema: ReadText,
	replay: "safe",
	subject: ({ path }) => ({ path }),
	execute: async ({ path, ...options }, api, context) =>
		answered(await readText(await bytesAt(api.env, path, context), options, path, context.abortSignal).catch(refuse)),
});

const cellsTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "cells"),
	description:
		"Reads cells of an XLSX, ODS or CSV file as values to compute with: numbers, texts, booleans, and dates as ISO text, with the " +
		"formulas behind them. At most 5,000 cells at once; `more` is the range that goes on.",
	parameters: obj({
		path,
		sheet: opt(described(str({ min: 1, max: SHEET_NAME_MAX }), "The sheet's name; the first shown when left out.")),
		range: opt(described(str({ min: 2, max: 40 }), "Such as A1:F200; all the sheet uses when left out.")),
	}),
	structuredOutputSchema: SheetCells,
	replay: "safe",
	subject: ({ path }) => ({ path }),
	execute: async ({ path, ...options }, api, context) =>
		answered(await readCells(await bytesAt(api.env, path, context), options, path).catch(refuse)),
});

const overwrite = opt(described(bool(), "Whether to replace a file already there: without it, the call is refused."));
const title = opt(described(str({ max: 255 }), "The title its properties give."));
const author = opt(described(str({ max: 255 }), "The author its properties give."));

const Written = {
	path: described(str(), "The file written, in full."),
	size: described(int({ min: 1 }), "Its bytes."),
};

const writeXlsxTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "write-xlsx"),
	description:
		"Writes a new Excel workbook (XLSX) from sheets of rows: numbers, texts, booleans, dates and formulas, with number " +
		"formats. The first row is a head: bold, kept in sight, with filters. A formula's value is computed when Excel opens the file.",
	parameters: obj({ path, sheets: arr(SheetToWrite), title, author, overwrite }),
	structuredOutputSchema: obj({
		...Written,
		sheets: arr(obj({ name: str(), range: union([str(), nul()]) })),
	}),
	subject: ({ path }) => ({ path }),
	execute: async ({ path, sheets, title, author, overwrite }, api, context) => {
		const target = await targetAt(api.env, path, "xlsx", overwrite, context);
		const { bytes, ranges } = written(() => writeWorkbook(sheets, { title, author }, new Date()));
		return answered({ ...(await target.write(bytes)), sheets: [...ranges] });
	},
});

const writeDocxTool = defineTool({
	name: agentTool(OfficeToolsKind.name, "write-docx"),
	description:
		"Writes a new Word document (DOCX) from Markdown: headings, lists, tables, quotes, code, links, and pictures from " +
		"PNG, JPEG or GIF files on this machine, all in Word's own styles.",
	parameters: obj({
		path,
		markdown: described(
			str({ max: MARKDOWN_MAX }),
			"The text. A picture is `![what it shows](chart.png)`, its path full or relative to where you work.",
		),
		title,
		author,
		paper: opt(described(oneOf("a4", "letter"), "The paper's size, a4 when left out.")),
		overwrite,
	}),
	structuredOutputSchema: obj({
		...Written,
		missing: described(arr(str()), "The pictures that couldn't be put in; their descriptions stand in the text."),
	}),
	subject: ({ path }) => ({ path }),
	execute: async ({ path, markdown, overwrite, ...options }, api, context) => {
		const target = await targetAt(api.env, path, "docx", overwrite, context);
		const { pictures, missing } = await picturesOf(target.env, markdown, context);
		return answered({
			...(await target.write(writeDocument(markdown, options, pictures, new Date()))),
			missing,
		});
	},
});

export default defineFacet((_host, self) => {
	switchedTools(self, OfficeToolsKind, [inspectTool, readTool, cellsTool, writeXlsxTool, writeDocxTool]);
	switchesTools(self, OfficeToolsKind, {
		description:
			"Word, Excel, OpenDocument spreadsheet, CSV, PowerPoint and PDF files: their outline, their text as Markdown, " +
			"their cells; and new Excel and Word files.",
		instructions:
			"Reading takes DOCX, XLSX, PPTX, their macro-enabled and template forms, ODS, CSV, TSV and PDF. Start with " +
			"inspect for a file you don't know, then read the pages, slides or sheet you need; use cells to compute. " +
			"Scanned PDF pages hold no text. write_xlsx and write_docx make whole new files: they can't change part of " +
			"one, and with overwrite: true everything the old file held is gone. " +
			`Names: tools.${agentKind(OfficeToolsKind.name)}__read({ path }).`,
		names: OFFICE_SWITCHES,
		seed: "Office",
	});
});

/** The conversation's files; refused where it has none. */
function filesOf(env: ExecutionEnv | undefined): ExecutionEnv {
	if (env === undefined) throw invalid("args", "office: there is no machine here to work with files on");
	return env;
}

/** The bytes of file `path` as the conversation's tools read it, at most `FILE_MAX`. */
async function bytesAt(env: ExecutionEnv | undefined, path: string, context: Context): Promise<Uint8Array> {
	const opened = await filesOf(env).openBinaryReader(path, undefined, context);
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

/** The file `path` to write, its name ending in `extension`; refused when it is there and not to be replaced. */
async function targetAt(
	given: ExecutionEnv | undefined,
	path: string,
	extension: string,
	overwrite: boolean | undefined,
	context: Context,
) {
	const env = filesOf(given);
	if (!path.toLowerCase().endsWith(`.${extension}`))
		throw invalid("args", `office: ${path} must end in .${extension}: that is the format written`);
	const full = await env.absolutePath(path, context);
	if (!full.ok) throw invalid("args", `office: ${path} can't be written: ${full.error.message}`);
	const free = async () => {
		if (overwrite) return;
		const there = await env.exists(full.value, context);
		if (!there.ok) throw invalid("args", `office: ${path} can't be written: ${there.error.message}`);
		if (there.value)
			throw invalid("args", `office: ${path} is already there: choose another name, or pass overwrite: true`);
	};
	await free();
	return {
		env,
		write: async (bytes: Uint8Array) => {
			// Another call may have written it meanwhile.
			await free();
			context.abortSignal?.throwIfAborted();
			const done = await env.writeFile(full.value, bytes, context);
			if (!done.ok) throw invalid("args", `office: ${path} can't be written: ${done.error.message}`);
			return { path: full.value, size: bytes.length };
		},
	};
}

/** The pictures `markdown` names, read from this machine; `missing` those that aren't there, are too many, or no picture. */
async function picturesOf(env: ExecutionEnv, markdown: string, context: Context) {
	const pictures = new Map<string, PictureToWrite>();
	const missing: string[] = [];
	let left = FILE_MAX;
	for (const address of picturesIn(markdown)) {
		const picture = pictures.size < PICTURES_MAX ? await pictureAt(env, address, context) : undefined;
		if (picture === undefined || picture.bytes.length > left) missing.push(address);
		else {
			left -= picture.bytes.length;
			pictures.set(address, picture);
		}
	}
	return { pictures, missing };
}

async function pictureAt(env: ExecutionEnv, address: string, context: Context): Promise<PictureToWrite | undefined> {
	// Nothing is fetched from the web: only files of this machine are put in.
	if (/^[a-z][a-z+.-]+:/i.test(address)) return undefined;
	for (const path of new Set([address, decodedAddress(address)])) {
		const bytes = await bytesAt(env, path, context).catch(() => undefined);
		if (bytes !== undefined) return pictureFrom(bytes);
	}
	return undefined;
}

/** `address` with its escapes (`%20`) read. */
function decodedAddress(address: string): string {
	try {
		return decodeURIComponent(address);
	} catch {
		return address;
	}
}

/** What `make` writes; what can't be written as asked is the tool's refusal. */
function written<T>(make: () => T): T {
	try {
		return make();
	} catch (error) {
		throw error instanceof NotWritable ? invalid("args", `office: ${error.message}`) : error;
	}
}

/** A document that can't be read, as the tool's refusal. */
function refuse(error: unknown): never {
	throw error instanceof DocumentFailure ? invalid("args", `office: ${error.message}`) : error;
}
