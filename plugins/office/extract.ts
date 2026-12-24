// What the agent's tools answer for a document's bytes: its outline (`inspect`), its text as Markdown (`read`) and a
// workbook's cells as values (`cells`).

import {
	arr,
	bool,
	described,
	int,
	invalid,
	lit,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { columnName, type Range, rangeName, rangeOf, type Sheet, type SheetWindow, type Workbook } from "./cells.ts";
import { openTable } from "./csv.ts";
import { readWord } from "./docx.ts";
import { DocumentFailure, failureOf } from "./failure.ts";
import { extensionsOf } from "./formats.ts";
import { cellText, gridMarkdown, markdownOf, notesMarkdown, partsOf, tableMarkdown } from "./markdown.ts";
import { blocksText, runsText } from "./model.ts";
import { openOpenSheet } from "./ods.ts";
import { openPackage, type PackageFile, type Properties } from "./package-file.ts";
import { openPdf, type PdfFile } from "./pdf.ts";
import { openDeck, type Shape, type Slide } from "./pptx.ts";
import { openWorkbook } from "./xlsx.ts";

/** The most characters one part of a text holds: a script's answer is cut past 40,000. */
export const PART_CHARACTERS = 30_000;
/** The most cells `cells` answers at once. */
export const CELLS_MAX = 5_000;
/** The most rows of a sheet `read` writes. */
const READ_ROWS = 2_000;
/** How much of a workbook's sheets one call looks through: scanning more keeps the session waiting too long. */
const SCANNED_MAX = 100 * 1024 * 1024;
/** The most entries of a kind `inspect` lists. */
const LISTED_MAX = 300;

const Listed = arr(obj({ level: int({ min: 1 }), text: str() }));

const About = {
	title: opt(str()),
	author: opt(str()),
	created: opt(str()),
	modified: opt(str()),
};

export const Inspected = union([
	obj({
		format: lit("docx"),
		...About,
		words: int({ min: 0 }),
		tables: int({ min: 0 }),
		pictures: int({ min: 0 }),
		comments: int({ min: 0 }),
		notes: int({ min: 0 }),
		headings: Listed,
		margins: described(arr(str()), "The texts of its page headers and footers."),
	}),
	obj({
		format: oneOf("xlsx", "ods", "csv"),
		...About,
		sheets: arr(
			obj({
				name: str(),
				hidden: bool(),
				range: opt(
					described(
						union([str(), nul()]),
						"The cells it uses, null when it is empty; left out, with `formulas`, for a sheet too large to look through " +
							"beside the others: read that one by itself.",
					),
				),
				formulas: opt(int({ min: 0 })),
			}),
		),
	}),
	obj({
		format: lit("pptx"),
		...About,
		slides: arr(
			obj({
				number: int({ min: 1 }),
				title: opt(str()),
				hidden: bool(),
				notes: described(bool(), "Whether it has speaker notes."),
			}),
		),
	}),
	obj({
		format: lit("pdf"),
		...About,
		pages: int({ min: 1 }),
		outline: Listed,
		form: described(arr(obj({ name: str(), value: str() })), "The filled-in fields of its form."),
	}),
]);

export type Inspected = Static<typeof Inspected>;

export const ReadText = obj({
	markdown: str(),
	part: int({ min: 1 }),
	parts: described(int({ min: 1 }), "How many parts the text has: read on with `part`."),
	note: opt(described(str(), "What the text leaves out.")),
});

export type ReadText = Static<typeof ReadText>;

export type ReadOptions = {
	readonly from?: number;
	readonly to?: number;
	readonly sheet?: string;
	readonly part?: number;
};

const Value = union([str(), num(), bool(), nul()]);

export const SheetCells = obj({
	sheet: str(),
	range: described(str(), "The cells answered."),
	rows: described(arr(arr(Value)), "Every row of the range, a value per column; dates as ISO text, null when empty."),
	formulas: described(arr(obj({ cell: str(), formula: str() })), "The formulas behind the values, without `=`."),
	more: opt(described(str(), "The range that goes on after this one.")),
});

export type SheetCells = Static<typeof SheetCells>;

export type CellsOptions = { readonly sheet?: string; readonly range?: string };

/** What a file is: a document or a deck in its package, a workbook of any format, or a PDF. */
type Opened =
	| { readonly format: "docx" | "pptx"; readonly office: PackageFile }
	| { readonly format: "xlsx" | "ods" | "csv"; readonly workbook: Workbook; readonly about: Properties }
	| { readonly format: "pdf"; readonly pdf: PdfFile };

/** The Office file or table `bytes` named `name`; nothing in a table as text says that it is one, but its name. */
function openedFrom(bytes: Uint8Array, name: string): Opened {
	const [, base = "", extension = ""] = /([^\\/]*?)(?:\.([^.\\/]*))?$/.exec(name) ?? [];
	if (extensionsOf("csv").includes(extension.toLowerCase()))
		return { format: "csv", workbook: openTable(bytes, base || "Table"), about: {} };
	const office = openPackage(bytes);
	const { format } = office;
	if (format === "docx" || format === "pptx") return { format, office };
	const workbook = format === "ods" ? openOpenSheet(office) : openWorkbook(office);
	return { format: format === "ods" ? "ods" : "xlsx", workbook, about: office.properties() };
}

/** Opens document `bytes` of file `name`, gives it to `use` and closes it; what can't be read is a `DocumentFailure`. */
async function withDocument<T>(bytes: Uint8Array, name: string, use: (opened: Opened) => T | Promise<T>): Promise<T> {
	try {
		// A PDF's header may stand after some other bytes.
		const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
		if (!head.includes("%PDF-")) return await use(openedFrom(bytes, name));
		const pdf = await openPdf(bytes);
		try {
			return await use({ format: "pdf", pdf });
		} finally {
			await pdf.close();
		}
	} catch (error) {
		// A refusal of what was asked says so itself.
		if (error instanceof AskedWrong) throw invalid("args", `office: ${error.message}`);
		throw failureOf(error);
	}
}

/** A call that asks for what the document hasn't. */
class AskedWrong extends Error {}

/**
 * The first of `sheets`, as many as one call looks through together and always one, each given to `read`; between two, the
 * worker's other work goes on, and a call no longer wanted (`signal`) ends. `left`: those not read.
 */
async function eachSheet<T>(sheets: readonly Sheet[], signal: AbortSignal | undefined, read: (sheet: Sheet) => T) {
	const found: T[] = [];
	let scanned = 0;
	for (const sheet of sheets) {
		scanned += sheet.size;
		if (found.length > 0) {
			if (scanned > SCANNED_MAX) break;
			await new Promise((resolve) => setTimeout(resolve));
			signal?.throwIfAborted();
		}
		found.push(read(sheet));
	}
	return { found, left: sheets.slice(found.length) };
}

/** The outline of document `bytes`. */
export function inspect(bytes: Uint8Array, name = "", signal?: AbortSignal): Promise<Inspected> {
	return withDocument(bytes, name, async (opened): Promise<Inspected> => {
		if (opened.format === "pdf") {
			const { pdf } = opened;
			return {
				format: "pdf",
				...(await pdf.properties()),
				pages: pdf.pages,
				outline: (await pdf.outline()).slice(0, LISTED_MAX),
				form: (await pdf.form()).slice(0, LISTED_MAX),
			};
		}
		if ("workbook" in opened) {
			const { format, workbook, about } = opened;
			const { found, left } = await eachSheet(workbook.sheets, signal, (sheet) => {
				const { used, formulas } = workbook.read(sheet, { rows: 0 });
				return {
					name: sheet.name,
					hidden: sheet.hidden,
					range: used === undefined ? null : rangeName(used),
					formulas,
				};
			});
			return { format, ...about, sheets: [...found, ...left.map(({ name, hidden }) => ({ name, hidden }))] };
		}
		const { office } = opened;
		const about = office.properties();
		if (opened.format === "docx") {
			const { blocks, comments, notes, margins } = readWord(office);
			const paragraphs = blocks.flatMap((block) => (block.kind === "paragraph" ? [block] : []));
			return {
				format: "docx",
				...about,
				words: blocksText(blocks).split(/\s+/).filter(Boolean).length,
				tables: blocks.filter((block) => block.kind === "table").length,
				pictures: paragraphs.flatMap(({ runs }) => runs).filter((run) => run.picture !== undefined).length,
				comments: comments.length,
				notes: notes.length,
				headings: paragraphs
					.flatMap(({ heading, runs }) => {
						const text = runsText(runs).trim();
						return heading === undefined || text === "" ? [] : [{ level: heading, text }];
					})
					.slice(0, LISTED_MAX),
				margins: [...margins],
			};
		}
		const deck = openDeck(office);
		return {
			format: "pptx",
			...about,
			slides: Array.from({ length: deck.count }, (_, at) => {
				const { number, title, hidden, notes } = deck.slide(at + 1);
				return { number, hidden, notes: notes !== undefined, ...(title === undefined ? {} : { title }) };
			}),
		};
	});
}

/** The text of document `bytes` as Markdown, the part asked for. */
export function readText(
	bytes: Uint8Array,
	{ from, to, sheet, part = 1 }: ReadOptions,
	name = "",
	signal?: AbortSignal,
): Promise<ReadText> {
	return withDocument(bytes, name, async (opened) => {
		const { format } = opened;
		if (sheet !== undefined && !("workbook" in opened)) throw new AskedWrong("`sheet` is a workbook's");
		if ((from !== undefined || to !== undefined) && format !== "pdf" && format !== "pptx")
			throw new AskedWrong("`from` and `to` are a PDF's pages or a deck's slides");
		const { markdown, note } =
			"pdf" in opened
				? await pdfText(opened.pdf, from, to)
				: "workbook" in opened
					? await workbookText(opened.workbook, sheet, signal)
					: format === "docx"
						? wordText(opened.office)
						: deckText(opened.office, from, to);
		const parts = partsOf(markdown, PART_CHARACTERS);
		const text = parts[part - 1];
		if (text === undefined) throw new AskedWrong(`the text has ${parts.length} parts, not ${part}`);
		return { markdown: text, part, parts: parts.length, ...(note === undefined ? {} : { note }) };
	});
}

type Written = { readonly markdown: string; readonly note?: string };

function wordText(file: PackageFile): Written {
	const { blocks, notes, comments } = readWord(file);
	return { markdown: [markdownOf(blocks), notesMarkdown(notes, comments)].filter(Boolean).join("\n\n") };
}

/** The numbers `from` to `to` of `count` pages or slides. */
function numbersOf(count: number, from = 1, to = count, what: string): number[] {
	if (from > count) throw new AskedWrong(`the document has ${count} ${what}, not ${from}`);
	if (from > to) throw new AskedWrong("`from` is after `to`");
	return Array.from({ length: Math.min(to, count) - from + 1 }, (_, at) => from + at);
}

async function pdfText(pdf: PdfFile, from: number | undefined, to: number | undefined): Promise<Written> {
	const pages: string[] = [];
	const empty: number[] = [];
	for (const number of numbersOf(pdf.pages, from, to, "pages")) {
		const text = await pdf.text(number);
		if (text === "") empty.push(number);
		else pages.push(`## Page ${number}\n\n${text}`);
	}
	if (empty.length === 0) return { markdown: pages.join("\n\n") };
	const listed = `${empty.slice(0, 20).join(", ")}${empty.length > 20 ? ", …" : ""}`;
	return {
		markdown: pages.join("\n\n"),
		note: `No text on page${empty.length === 1 ? "" : "s"} ${listed}: probably scanned or drawn, so it needs OCR.`,
	};
}

function deckText(file: PackageFile, from: number | undefined, to: number | undefined): Written {
	const deck = openDeck(file);
	if (deck.count === 0) return { markdown: "" };
	return {
		markdown: numbersOf(deck.count, from, to, "slides")
			.map((number) => slideMarkdown(deck.slide(number)))
			.join("\n\n"),
	};
}

function slideMarkdown({ number, title, hidden, shapes, notes }: Slide): string {
	const texts = shapes.filter((shape) => !shape.title).map(shapeMarkdown);
	return [
		`## Slide ${number}${title === undefined ? "" : `: ${title}`}${hidden ? " (hidden)" : ""}`,
		...texts,
		...(notes === undefined ? [] : [`Notes:\n\n${notes.replace(/^/gm, "> ")}`]),
	]
		.filter((text) => text.trim() !== "")
		.join("\n\n");
}

function shapeMarkdown({ content }: Shape): string {
	if (content.kind === "text") return markdownOf(content.paragraphs);
	if (content.kind === "table") return tableMarkdown(content.table);
	if (content.kind === "picture") return `[picture${content.alt ? `: ${content.alt}` : ""}]`;
	return "";
}

async function workbookText(
	workbook: Workbook,
	name: string | undefined,
	signal: AbortSignal | undefined,
): Promise<Written> {
	const sheets = name === undefined ? workbook.sheets : [sheetNamed(workbook, name)];
	const cut: string[] = [];
	const { found, left } = await eachSheet(sheets, signal, (sheet) => {
		const window = workbook.read(sheet, { rows: READ_ROWS });
		const { used } = window;
		const head = `## ${sheet.name}${sheet.hidden ? " (hidden)" : ""}`;
		if (used === undefined) return `${head}\n\n(empty)`;
		if (window.filled > READ_ROWS) cut.push(sheet.name);
		return `${head}\n\n${rangeName(used)}\n\n${sheetMarkdown(window, used)}`;
	});
	const notes = [
		...(cut.length === 0
			? []
			: [`Only the first ${READ_ROWS} rows of ${cut.join(", ")}: read the others with \`cells\`.`]),
		...(left.length === 0
			? []
			: [
					`Too large to read together, so left out: ${left.map((one) => one.name).join(", ")}. Read each by \`sheet\`.`,
				]),
	];
	return { markdown: found.join("\n\n"), ...(notes.length === 0 ? {} : { note: notes.join(" ") }) };
}

/** The rows of a sheet that hold cells, with their numbers, under the columns' letters that do. */
function sheetMarkdown({ rows }: SheetWindow, used: Range): string {
	const holding = new Set(rows.flatMap(({ cells }) => cells.map(({ column }) => column)));
	const columns = [...holding].filter((column) => column >= used.left).sort((a, b) => a - b);
	return gridMarkdown([
		["", ...columns.map(columnName)],
		...rows.map(({ row, cells }) => {
			const texts = new Map(
				cells.map(({ column, text, formula }) => [column, text || (formula ? `=${formula}` : "")]),
			);
			return [String(row + 1), ...columns.map((column) => cellText(texts.get(column) ?? ""))];
		}),
	]);
}

function sheetNamed({ sheets }: Workbook, name: string): Sheet {
	const found =
		sheets.find((sheet) => sheet.name === name) ??
		sheets.find((sheet) => sheet.name.toLowerCase() === name.toLowerCase());
	if (found === undefined)
		throw new AskedWrong(`no sheet “${name}”; it has ${sheets.map((sheet) => `“${sheet.name}”`).join(", ")}`);
	return found;
}

/** The cells of a sheet of workbook `bytes` as values: a range of it, or all it uses. */
export function readCells(bytes: Uint8Array, { sheet: name, range }: CellsOptions, file = ""): Promise<SheetCells> {
	return withDocument(bytes, file, (opened) => {
		if (!("workbook" in opened)) throw new AskedWrong("only a workbook or a table has cells");
		const { workbook } = opened;
		const sheet =
			name === undefined
				? (workbook.sheets.find(({ hidden }) => !hidden) ?? workbook.sheets[0])
				: sheetNamed(workbook, name);
		if (sheet === undefined) throw new DocumentFailure("unsupported", "the workbook has no sheet of cells");
		const asked = range === undefined ? undefined : rangeOf(range);
		if (range !== undefined && asked === undefined) throw new AskedWrong(`“${range}” is no range such as A1:C20`);
		const wanted = asked ?? workbook.read(sheet, { rows: 0 }).used;
		if (wanted === undefined) return { sheet: sheet.name, range: "A1", rows: [], formulas: [] };

		const width = wanted.right - wanted.left + 1;
		if (width > CELLS_MAX) throw new AskedWrong(`the range is ${width} columns wide: ask for fewer`);
		const bottom = Math.min(wanted.bottom, wanted.top + Math.floor(CELLS_MAX / width) - 1);
		const given: Range = { ...wanted, bottom };
		const rows = Array.from({ length: bottom - wanted.top + 1 }, () =>
			new Array<SheetCells["rows"][number][number]>(width).fill(null),
		);
		const formulas: SheetCells["formulas"] = [];
		for (const { row, cells } of workbook.read(sheet, given).rows)
			for (const { column, value, formula } of cells) {
				const line = rows[row - wanted.top];
				if (line !== undefined) line[column - wanted.left] = value === "" ? null : value;
				if (formula !== undefined) formulas.push({ cell: `${columnName(column)}${row + 1}`, formula });
			}
		return {
			sheet: sheet.name,
			range: rangeName(given),
			rows,
			formulas,
			...(bottom < wanted.bottom ? { more: rangeName({ ...wanted, top: bottom + 1 }) } : {}),
		};
	});
}
