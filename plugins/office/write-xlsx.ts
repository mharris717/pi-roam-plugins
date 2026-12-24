// Writes a workbook from rows of values: numbers, texts, dates and formulas, with a head row that stays in sight and can
// be filtered, number formats, and columns as wide as what they hold.

import { arr, bool, described, nul, num, obj, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { COLUMNS_MAX, columnName, ROWS_MAX, rangeName } from "./cells.ts";
import { DECLARATION, escaped, type Part, packed, RELATIONSHIPS, relationships, type Said } from "./write-package.ts";

/** The most cells one call writes. */
const CELLS_MAX = 500_000;
/** Excel's own bound for a cell's text. */
const TEXT_MAX = 32_767;

const format = opt(described(str({ min: 1, max: 255 }), "An Excel number format: `#,##0.00`, `0%`, `yyyy-mm-dd`."));

const Cell = union([
	str(),
	num(),
	bool(),
	nul(),
	obj({
		value: opt(union([str(), num(), bool()])),
		formula: opt(
			described(
				str({ min: 1, max: 8_192 }),
				"Such as `SUM(B2:B9)`. Give what it comes to as `value` too: Excel computes it again on opening, but a viewer shows only what the file holds.",
			),
		),
		date: opt(described(str(), "An ISO date, time or both: `2026-01-31`, `2026-01-31T09:30`.")),
		format,
		bold: opt(bool()),
	}),
]);

export const SheetToWrite = obj({
	name: described(str({ min: 1, max: 31 }), "The sheet's name."),
	rows: described(
		arr(arr(Cell)),
		"The cells by row, from A1. A text stays a text, also one that starts with `=`; a formula is `{ formula }`.",
	),
	header: opt(
		described(bool(), "Whether the first row is a head: bold, kept in sight, with filters. True when left out."),
	),
	columns: opt(
		described(
			arr(obj({ width: opt(num({ min: 0, max: 255 })), format })),
			"By column: its width in characters (fitted when left out) and the format of its numbers.",
		),
	),
});

export type SheetToWrite = Static<typeof SheetToWrite>;
type CellToWrite = SheetToWrite["rows"][number][number];

/** A workbook that can't be written as asked, with what to change. */
export class NotWritable extends Error {}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/** The workbook of `sheets` as an XLSX file, and the cells each uses. */
export function writeWorkbook(
	sheets: readonly SheetToWrite[],
	said: Said,
	now: Date,
): {
	readonly bytes: Uint8Array;
	readonly ranges: readonly { readonly name: string; readonly range: string | null }[];
} {
	if (sheets.length === 0) throw new NotWritable("a workbook needs a sheet");
	const names = new Set<string>();
	let count = 0;
	for (const { name, rows } of sheets) {
		if (/[[\]:*?/\\]/.test(name) || /^'|'$/.test(name) || name.trim() === "")
			throw new NotWritable(
				`“${name}” is no sheet name Excel takes: leave out [ ] : * ? / \\ and quotes at its ends`,
			);
		if (names.has(name.toLowerCase())) throw new NotWritable(`two sheets are named “${name}”`);
		names.add(name.toLowerCase());
		if (rows.length > ROWS_MAX) throw new NotWritable(`“${name}” has more than ${ROWS_MAX} rows`);
		for (const row of rows) {
			count += row.length;
			if (row.length > COLUMNS_MAX) throw new NotWritable(`“${name}” has more than ${COLUMNS_MAX} columns`);
		}
	}
	if (count > CELLS_MAX) throw new NotWritable(`the sheets have ${count} cells, at most ${CELLS_MAX} are written`);

	const looks = lookTable();
	const parts: Part[] = sheets.map((sheet, at) => ({
		name: `xl/worksheets/sheet${at + 1}.xml`,
		content: sheetXml(sheet, looks.of, at === 0),
		type: `${TYPE}.worksheet+xml`,
	}));
	const workbook =
		`${DECLARATION}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><sheets>` +
		sheets
			.map(({ name }, at) => `<sheet name="${escaped(name)}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`)
			.join("") +
		'</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>';
	const links = [
		...sheets.map((_, at) => ({ id: `rId${at + 1}`, type: "worksheet", target: `worksheets/sheet${at + 1}.xml` })),
		{ id: `rId${sheets.length + 1}`, type: "styles", target: "styles.xml" },
	];
	return {
		bytes: packed(
			{ name: "xl/workbook.xml", content: workbook, type: `${TYPE}.sheet.main+xml` },
			[
				...parts,
				{ name: "xl/styles.xml", content: looks.xml(), type: `${TYPE}.styles+xml` },
				{ name: "xl/_rels/workbook.xml.rels", content: relationships(links) },
			],
			said,
			now,
		),
		ranges: sheets.map(({ name, rows }) => ({ name, range: usedBy(rows) })),
	};
}

function widthOf(rows: SheetToWrite["rows"]): number {
	return rows.reduce((width, row) => Math.max(width, row.length), 0);
}

function usedBy(rows: SheetToWrite["rows"]): string | null {
	const width = widthOf(rows);
	return width === 0 ? null : rangeName({ top: 0, left: 0, bottom: rows.length - 1, right: width - 1 });
}

/** How a cell looks. */
type Look = {
	readonly format?: string | undefined;
	readonly bold?: boolean;
	readonly head?: boolean;
	readonly wrap?: boolean;
};

function sheetXml({ rows, header = true, columns = [] }: SheetToWrite, lookOf: (look: Look) => number, first: boolean) {
	const width = Math.max(widthOf(rows), columns.length);
	const fitted = new Array<number>(width).fill(0);
	const lines = rows.map((row, at) => {
		const head = header && at === 0;
		const cells = row.map((given, column) => {
			const reference = `${columnName(column)}${at + 1}`;
			const cell = given !== null && typeof given === "object" ? given : { value: given ?? undefined };
			const { content, type, shown, format } = contentOf(cell, reference);
			fitted[column] = Math.max(
				fitted[column] ?? 0,
				...shown.split("\n").map((line) => line.length + (head ? 3 : 1)),
			);
			if (content === "" && !head) return "";
			const style = lookOf({
				format:
					cell.format ?? (type === undefined ? (head ? undefined : columns[column]?.format) : undefined) ?? format,
				bold: head || cell.bold === true,
				head,
				wrap: shown.includes("\n"),
			});
			return `<c r="${reference}"${style === 0 ? "" : ` s="${style}"`}${type === undefined ? "" : ` t="${type}"`}>${content}</c>`;
		});
		return `<row r="${at + 1}">${cells.join("")}</row>`;
	});
	const range = usedBy(rows);
	const frozen = header && rows.length > 1;
	return (
		`${DECLARATION}<worksheet xmlns="${MAIN}"><sheetViews><sheetView${first ? ' tabSelected="1"' : ""} workbookViewId="0">` +
		(frozen ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : "") +
		"</sheetView></sheetViews>" +
		(width === 0
			? ""
			: `<cols>${fitted
					.map((fit, at) => {
						const wide = columns[at]?.width ?? Math.min(60, Math.max(9, fit));
						return `<col min="${at + 1}" max="${at + 1}" width="${wide}" customWidth="1"/>`;
					})
					.join("")}</cols>`) +
		`<sheetData>${lines.join("")}</sheetData>${frozen && range !== null ? `<autoFilter ref="${range}"/>` : ""}</worksheet>`
	);
}

/** What stands in cell `reference`: its XML, its type where it is no number, its text as shown, its own format. */
function contentOf(
	{ value, formula, date }: Exclude<CellToWrite, string | number | boolean | null>,
	reference: string,
): { readonly content: string; readonly type?: string; readonly shown: string; readonly format?: string } {
	if (date !== undefined && (value !== undefined || formula !== undefined))
		throw new NotWritable(`${reference} has a \`date\` beside a \`value\` or a \`formula\``);
	if (formula !== undefined) {
		const written = `<f>${escaped(withPrefixes(formula.trim().replace(/^=/, "")))}</f>`;
		if (value === undefined) return { content: written, shown: "" };
		const type = typeof value === "string" ? "str" : typeof value === "boolean" ? "b" : undefined;
		const stored = typeof value === "boolean" ? String(Number(value)) : escaped(String(value));
		return { content: `${written}<v>${stored}</v>`, shown: String(value), ...(type === undefined ? {} : { type }) };
	}
	if (date !== undefined) {
		const { serial, format } = serialOf(date, reference);
		return { content: `<v>${serial}</v>`, shown: format, format };
	}
	if (value === undefined || value === "") return { content: "", shown: "" };
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new NotWritable(`${reference} is no finite number`);
		return { content: `<v>${value}</v>`, shown: String(value) };
	}
	if (typeof value === "boolean") return { content: `<v>${value ? 1 : 0}</v>`, type: "b", shown: String(value) };
	if (value.length > TEXT_MAX) throw new NotWritable(`${reference} has more than ${TEXT_MAX} characters`);
	const text = value.replaceAll("\r\n", "\n");
	return { content: `<is><t xml:space="preserve">${escaped(text)}</t></is>`, type: "inlineStr", shown: text };
}

/** ISO `date` as Excel counts it: days since the end of 1899, the time their fraction; and the format that shows it. */
function serialOf(date: string, reference: string): { readonly serial: number; readonly format: string } {
	const match =
		/^(?:(\d{4})-(\d{2})-(\d{2}))?(?:(?:^|[T ])(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:\d{2})?$/.exec(
			date,
		);
	const wrong = () => new NotWritable(`${reference}: “${date}” is no ISO date such as 2026-01-31 or 2026-01-31T09:30`);
	if (match === null || date === "") throw wrong();
	const [, year, month, day, hours, minutes, seconds = "0"] = match;
	const time = hours === undefined ? 0 : (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) / 86_400;
	if (time >= 1 || Number(minutes ?? 0) > 59 || Number(seconds) > 59) throw wrong();
	const clock = match[6] === undefined ? "hh:mm" : "hh:mm:ss";
	if (year === undefined) return { serial: time, format: clock };
	const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
	if (at.getUTCMonth() !== Number(month) - 1 || at.getUTCDate() !== Number(day)) throw wrong();
	const days = Math.round(at.getTime() / 86_400_000) + 25_569;
	// Excel counts a 29 February 1900 that never was, so the days before it are one less.
	const serial = days < 61 ? days - 1 : days;
	if (serial < 1) throw new NotWritable(`${reference}: Excel has no dates before 1900; write “${date}” as a text`);
	return { serial: serial + time, format: hours === undefined ? "yyyy-mm-dd" : `yyyy-mm-dd ${clock}` };
}

/**
 * `formula` with the prefixes Excel stores newer functions, and the names a LET or a LAMBDA gives, under: without them it
 * shows `#NAME?`.
 */
function withPrefixes(formula: string): string {
	const given = givenNames(formula);
	const named =
		given.size === 0
			? formula
			: formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|(?<![\w.!])[A-Z_][\w.]*(?![\w.]*!)/gi, (match) =>
					given.has(match.toUpperCase()) ? `_xlpm.${match}` : match,
				);
	return named.replace(/"(?:[^"]|"")*"|(?<![\w.])([A-Z][A-Z0-9.]*)(?=\()/gi, (match, name: string | undefined) => {
		const upper = name?.toUpperCase() ?? "";
		if (SHEET_FUNCTIONS.has(upper)) return `_xlfn._xlws.${upper}`;
		return NEWER_FUNCTIONS.has(upper) ? `_xlfn.${upper}` : match;
	});
}

/** The names LET (each first of a pair) and LAMBDA (all but its last) give in `formula`, in capitals. */
function givenNames(formula: string): Set<string> {
	const names = new Set<string>();
	/** The calls now open: which each is, and at which of its arguments. */
	const calls: { readonly name: string; at: number }[] = [];
	const tokens = formula.match(/"(?:[^"]|"")*"|'(?:[^']|'')*'|[A-Z_][\w.]*|[^\s]/gi) ?? [];
	tokens.forEach((token, index) => {
		const before = tokens[index - 1] ?? "";
		const call = calls.at(-1);
		if (token === "(" || token === "{") calls.push({ name: token === "(" ? before.toUpperCase() : "", at: 0 });
		else if (token === ")" || token === "}") calls.pop();
		else if (call === undefined) return;
		else if (token === ",") call.at++;
		else if ((before === "(" || before === ",") && tokens[index + 1] === "," && /^[A-Z_]/i.test(token))
			if (call.name === "LAMBDA" || (call.name === "LET" && call.at % 2 === 0)) names.add(token.toUpperCase());
	});
	return names;
}

const SHEET_FUNCTIONS: ReadonlySet<string> = new Set(["FILTER", "SORT"]);
const NEWER_FUNCTIONS: ReadonlySet<string> = new Set(
	(
		"CONCAT IFNA IFS LET LAMBDA MAP REDUCE SCAN BYROW BYCOL MAKEARRAY ISOMITTED MAXIFS MINIFS RANDARRAY SEQUENCE SORTBY SWITCH TEXTJOIN UNIQUE XLOOKUP XMATCH XOR " +
		"DAYS ISOWEEKNUM NUMBERVALUE STDEV.S STDEV.P VAR.S VAR.P PERCENTILE.INC PERCENTILE.EXC QUARTILE.INC RANK.EQ " +
		"TEXTBEFORE TEXTAFTER TEXTSPLIT VSTACK HSTACK TOCOL TOROW TAKE DROP CHOOSECOLS CHOOSEROWS"
	).split(" "),
);

/** The looks of a workbook's cells: each gets its number once, and `xml` writes them all. */
function lookTable() {
	const formats: string[] = [];
	const looks = [""];
	const written = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
	return {
		of: ({ format = "General", bold = false, head = false, wrap = false }: Look): number => {
			const key = format === "General" && !bold && !head && !wrap ? "" : JSON.stringify([format, bold, head, wrap]);
			const known = looks.indexOf(key);
			if (known >= 0) return known;
			let id = 0;
			if (format !== "General") {
				if (!formats.includes(format)) formats.push(format);
				id = 164 + formats.indexOf(format);
			}
			written.push(
				`<xf numFmtId="${id}" fontId="${bold ? 1 : 0}" fillId="${head ? 2 : 0}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"${
					wrap ? ' applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' : "/>"
				}`,
			);
			return looks.push(key) - 1;
		},
		xml: (): string => {
			const font = '<sz val="11"/><name val="Calibri"/><family val="2"/>';
			return (
				`${DECLARATION}<styleSheet xmlns="${MAIN}">` +
				(formats.length === 0
					? ""
					: `<numFmts count="${formats.length}">${formats
							.map((format, at) => `<numFmt numFmtId="${164 + at}" formatCode="${escaped(format)}"/>`)
							.join("")}</numFmts>`) +
				`<fonts count="2"><font>${font}</font><font><b/>${font}</font></fonts>` +
				'<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
				'<fill><patternFill patternType="solid"><fgColor rgb="FFE7ECF3"/><bgColor indexed="64"/></patternFill></fill></fills>' +
				'<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
				'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
				`<cellXfs count="${written.length}">${written.join("")}</cellXfs>` +
				'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
			);
		},
	};
}
