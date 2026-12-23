// Excel workbooks: a sheet's cells by row, each with its value, its text as Excel shows it, and its formula. A sheet is
// read a window at a time: its XML is scanned, and only the window's cells are kept.

import { format, getFormatFromId, isDateFormat } from "numfmt";
import type { PackageFile } from "./package-file.ts";
import { attribute, childOf, childrenOf, isOn, numberOf, relationId, scanXml } from "./xml.ts";

/** Excel's own bounds. */
const ROWS_MAX = 1_048_576;
const COLUMNS_MAX = 16_384;

export type CellValue = string | number | boolean;

export type SheetCell = {
	/** From 0. */
	readonly column: number;
	/** A date is its ISO text. */
	readonly value: CellValue;
	/** The value in the cell's number format. */
	readonly text: string;
	readonly formula?: string;
};

export type SheetRow = { readonly row: number; readonly cells: readonly SheetCell[] };

/** A rectangle of cells, from 0, both ends included. */
export type Range = { readonly top: number; readonly left: number; readonly bottom: number; readonly right: number };

/** A window of a sheet. */
export type SheetWindow = {
	/** The window's rows that hold cells, in order. */
	readonly rows: readonly SheetRow[];
	/** Every merged range of the sheet. */
	readonly merges: readonly Range[];
	/** The cells the sheet uses; `undefined` for an empty one. */
	readonly used?: Range;
	/** The widths of its columns in characters, where set. */
	readonly widths: ReadonlyMap<number, number>;
};

export type Sheet = { readonly name: string; readonly hidden: boolean; readonly part: string };

export type Workbook = {
	readonly sheets: readonly Sheet[];
	readonly read: (sheet: Sheet, window?: Partial<Range>) => SheetWindow;
};

/** Opens the workbook `file`. */
export function openWorkbook(file: PackageFile): Workbook {
	const root = file.xml(file.main);
	const relations = file.relations(file.main);
	const sheets = childrenOf(childOf(root, "sheets"), "sheet").flatMap((element): Sheet[] => {
		const relation = relations.get(relationId(element) ?? "");
		// A chart sheet has no cells.
		if (relation === undefined || relation.external || relation.type !== "worksheet") return [];
		const state = attribute(element, "state");
		return [
			{
				name: attribute(element, "name") ?? "",
				hidden: state === "hidden" || state === "veryHidden",
				part: relation.target,
			},
		];
	});
	const from1904 = isOn(attribute(childOf(root, "workbookPr"), "date1904"));
	let shared: readonly string[] | undefined;
	let formats: readonly string[] | undefined;
	return {
		sheets,
		read: (sheet, window) => {
			shared ??= sharedStrings(file);
			formats ??= cellFormats(file);
			return readSheet(file.text(sheet.part) ?? "", window ?? {}, { shared, formats, from1904 });
		},
	};
}

/** The workbook's shared texts, their phonetic guides left out. */
function sharedStrings(file: PackageFile): string[] {
	const texts: string[] = [];
	const part = file.related(file.main, "sharedStrings");
	const content = part === undefined ? undefined : file.text(part);
	if (content === undefined) return texts;
	let text = "";
	let inText = false;
	let phonetic = 0;
	scanXml(content, {
		open: (name) => {
			if (name === "si") text = "";
			else if (name === "rPh") phonetic++;
			else if (name === "t") inText = phonetic === 0;
		},
		close: (name) => {
			if (name === "si") texts.push(text);
			else if (name === "rPh") phonetic--;
			else if (name === "t") inText = false;
		},
		text: (value) => {
			if (inText) text += value;
		},
	});
	return texts;
}

/** The number format of each cell style, by its index. */
function cellFormats(file: PackageFile): string[] {
	const root = file.xml(file.related(file.main, "styles") ?? "");
	const own = new Map<number, string>();
	for (const element of childrenOf(childOf(root, "numFmts"), "numFmt"))
		own.set(numberOf(element, "numFmtId") ?? -1, attribute(element, "formatCode") ?? "General");
	return childrenOf(childOf(root, "cellXfs"), "xf").map((element) => {
		const id = numberOf(element, "numFmtId") ?? 0;
		return own.get(id) ?? getFormatFromId(id) ?? "General";
	});
}

type Context = { readonly shared: readonly string[]; readonly formats: readonly string[]; readonly from1904: boolean };

function readSheet(content: string, window: Partial<Range>, context: Context): SheetWindow {
	const { top = 0, left = 0, bottom = ROWS_MAX - 1, right = COLUMNS_MAX - 1 } = window;
	const rows: SheetRow[] = [];
	const merges: Range[] = [];
	const widths = new Map<number, number>();
	/** The formulas other cells share, by their index, with the cell each was written for. */
	const formulas = new Map<string, { readonly formula: string; readonly row: number; readonly column: number }>();
	let used: Range | undefined;

	let row = -1;
	let column = -1;
	let cells: SheetCell[] = [];
	let type = "n";
	let style = 0;
	let value: string | undefined;
	let formula: string | undefined;
	let sharedBy: string | undefined;
	/** What the text now read belongs to. */
	let into: "value" | "formula" | undefined;
	let phonetic = false;

	const endCell = () => {
		if (sharedBy !== undefined) {
			const written = formulas.get(sharedBy);
			if (formula) formulas.set(sharedBy, { formula, row, column });
			else if (written !== undefined) formula = shifted(written.formula, row - written.row, column - written.column);
		}
		if ((value === undefined || value === "") && !formula) return;
		used = {
			top: Math.min(used?.top ?? row, row),
			left: Math.min(used?.left ?? column, column),
			bottom: Math.max(used?.bottom ?? row, row),
			right: Math.max(used?.right ?? column, column),
		};
		if (row < top || row > bottom || column < left || column > right) return;
		cells.push({ column, ...shownValue(value ?? "", type, style, context), ...(formula ? { formula } : {}) });
	};

	scanXml(content, {
		open: (name, attributes) => {
			switch (name) {
				case "row": {
					// A row or a cell without a reference follows the one before it.
					const at = Number(attributes.r);
					row = Number.isInteger(at) && at > 0 && at <= ROWS_MAX ? at - 1 : row + 1;
					column = -1;
					cells = [];
					break;
				}
				case "c": {
					const at = attributes.r === undefined ? undefined : cellAt(attributes.r);
					column = at?.column ?? column + 1;
					type = attributes.t ?? "n";
					style = Number(attributes.s ?? 0);
					value = undefined;
					formula = undefined;
					sharedBy = undefined;
					break;
				}
				case "v":
					value = "";
					into = "value";
					break;
				case "t":
					if (type !== "inlineStr" || phonetic) break;
					value ??= "";
					into = "value";
					break;
				case "rPh":
					phonetic = true;
					break;
				case "f":
					formula = "";
					into = "formula";
					if (attributes.t === "shared") sharedBy = attributes.si;
					break;
				case "mergeCell": {
					const range = rangeOf(attributes.ref ?? "");
					if (range !== undefined) merges.push(range);
					break;
				}
				case "col": {
					const [first, last, width] = [Number(attributes.min), Number(attributes.max), Number(attributes.width)];
					if (!(first >= 1 && width >= 0)) break;
					const hidden = isOn(attributes.hidden);
					// A width often runs to the sheet's last column: only the columns a window may show are kept.
					for (let at = first; at <= Math.min(last, 1_024); at++) widths.set(at - 1, hidden ? 0 : width);
					break;
				}
			}
		},
		close: (name) => {
			if (name === "c") endCell();
			else if (name === "row") {
				if (cells.length > 0) rows.push({ row, cells });
				cells = [];
			} else if (name === "v" || name === "t" || name === "f") into = undefined;
			else if (name === "rPh") phonetic = false;
		},
		text: (text) => {
			if (into === "value") value = (value ?? "") + text;
			else if (into === "formula") formula = (formula ?? "") + text;
		},
	});
	return { rows, merges, widths, ...(used === undefined ? {} : { used }) };
}

/** Stored value `raw` of a cell of type `type` and style `style`: what it is, and its text as shown. */
function shownValue(
	raw: string,
	type: string,
	style: number,
	{ shared, formats, from1904 }: Context,
): { readonly value: CellValue; readonly text: string } {
	if (type === "b") return raw === "1" ? { value: true, text: "TRUE" } : { value: false, text: "FALSE" };
	const pattern = formats[style] ?? "General";
	if (type === "s" || type === "str" || type === "inlineStr" || type === "e" || type === "d") {
		const text = type === "s" ? (shared[Number(raw)] ?? "") : raw;
		return { value: text, text };
	}
	const number = Number(raw);
	if (raw.trim() === "" || !Number.isFinite(number)) return { value: raw, text: raw };
	const text = formatted(pattern, number, from1904);
	if (!isDateFormat(pattern)) return { value: number, text };
	return { value: isoDate(number, pattern, from1904) ?? number, text };
}

/** `number` in number format `pattern`; plain where the pattern can't be read. */
export function formatted(pattern: string, number: number, epoch1904: boolean): string {
	try {
		return format(pattern, number, { locale: "en-US", epoch1904 });
	} catch {
		return String(number);
	}
}

/** Day `serial` as ISO text: a date, a time or both, as its format `pattern` shows; `undefined` for a duration. */
function isoDate(serial: number, pattern: string, from1904: boolean): string | undefined {
	if (/\[[hms]+\]/i.test(pattern) || serial < 0) return undefined;
	const shown = pattern.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "").toLowerCase();
	const [day, time] = [/[yd]|mmm/.test(shown), /[hs]/.test(shown)];
	const iso = time ? "yyyy-mm-dd\\Thh:mm:ss" : "yyyy-mm-dd";
	// A workbook made on an old Mac counts its days from 1904.
	return formatted(day ? iso : "hh:mm:ss", serial, from1904);
}

/** `formula` moved down `rows` and right `columns`: its references, but for those fixed by `$`; not its texts. */
export function shifted(formula: string, rows: number, columns: number): string {
	return formula.replace(
		/"(?:[^"]|"")*"|'(?:[^']|'')*'|(?<![\w.$])(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\w.(!])/g,
		(match, fixedColumn: string | undefined, letters: string, fixedRow: string, digits: string) => {
			if (letters === undefined) return match;
			const at = cellAt(letters + digits);
			if (at === undefined) return match;
			const column = fixedColumn ? at.column : at.column + columns;
			const row = fixedRow ? at.row : at.row + rows;
			if (row < 0 || column < 0) return "#REF!";
			return `${fixedColumn}${columnName(column)}${fixedRow}${row + 1}`;
		},
	);
}

/** Column `column` (from 0) by its letters. */
export function columnName(column: number): string {
	let name = "";
	for (let left = column + 1; left > 0; left = Math.floor((left - 1) / 26))
		name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
	return name;
}

/** The cell reference `reference` ("B12") names, from 0; `undefined` for none on a sheet. */
export function cellAt(reference: string): { readonly row: number; readonly column: number } | undefined {
	const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(reference.trim());
	if (match === null) return undefined;
	let column = 0;
	for (const letter of match[1]!.toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
	const row = Number(match[2]);
	return column > COLUMNS_MAX || row > ROWS_MAX ? undefined : { row: row - 1, column: column - 1 };
}

/** The range `text` ("A1:C20", "B2") names; `undefined` for none. */
export function rangeOf(text: string): Range | undefined {
	const [first = "", last = first, ...rest] = text.split(":");
	const [from, to] = [cellAt(first), cellAt(last)];
	if (from === undefined || to === undefined || rest.length > 0) return undefined;
	return {
		top: Math.min(from.row, to.row),
		left: Math.min(from.column, to.column),
		bottom: Math.max(from.row, to.row),
		right: Math.max(from.column, to.column),
	};
}

/** `range` as Excel writes it. */
export function rangeName({ top, left, bottom, right }: Range): string {
	const first = `${columnName(left)}${top + 1}`;
	const last = `${columnName(right)}${bottom + 1}`;
	return first === last ? first : `${first}:${last}`;
}
