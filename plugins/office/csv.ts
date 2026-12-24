// A table as text (CSV, TSV): its cells as written, with the separator found in the text itself, quoted cells and any of
// the usual encodings. It opens as a workbook of one sheet.

import { type CellValue, gathering, type SheetCell, type SheetWindow, type Workbook } from "./cells.ts";
import { DocumentFailure } from "./failure.ts";

/** The most cells of a table read: past it the text viewer and the agent's own tools do better. */
const CELLS_MAX = 5_000_000;

/** A table: its rows of cells as written, and what separates them. */
export type TextTable = { readonly rows: readonly (readonly string[])[]; readonly separator: string };

/** The text of `bytes`: UTF-8 or UTF-16 by its byte order mark, UTF-8 without one, else Windows' western encoding. */
export function decodedText(bytes: Uint8Array): string {
	const [first, second] = bytes;
	if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
	if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}

/** Table `bytes`, its separator found unless `separator` says it. */
export function readTable(bytes: Uint8Array, separator?: string): TextTable {
	const text = decodedText(bytes);
	if (text.includes("\0")) throw new DocumentFailure("unsupported", "the file is no text, so no table either");
	// Excel's own first line, which names the separator.
	const named = /^sep=(.)\r?\n/i.exec(text);
	const by = separator ?? named?.[1] ?? separatorOf(text);
	return { rows: rowsOf(named === null ? text : text.slice(named[0].length), by), separator: by };
}

const SEPARATORS = [",", ";", "\t", "|"] as const;

/** The separator that cuts the first rows of `text` most evenly: the same count of cells, and the most of them. */
function separatorOf(text: string): string {
	const head = text.slice(0, 64 * 1024);
	let best: { readonly separator: string; readonly score: number } = { separator: ",", score: 0 };
	for (const separator of SEPARATORS) {
		const widths = rowsOf(head, separator, 50).map((row) => row.length);
		// The last row may be cut short by the end of the sample.
		if (widths.length > 2) widths.pop();
		const counts = new Map<number, number>();
		for (const width of widths) if (width > 1) counts.set(width, (counts.get(width) ?? 0) + 1);
		for (const [width, count] of counts) {
			const score = (count / widths.length) * 1_000 + Math.min(width, 100);
			if (score > best.score) best = { separator, score };
		}
	}
	return best.separator;
}

/** `text` cut into rows of cells (RFC 4180, and stray quotes as they stand); empty lines are left out. */
function rowsOf(text: string, separator: string, most = Number.POSITIVE_INFINITY): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let count = 0;
	let at = 0;
	const end = () => {
		if (row.length > 1 || row[0] !== "") rows.push(row);
		row = [];
	};
	while (at <= text.length && rows.length < most) {
		let cell = "";
		if (text[at] === '"') {
			at++;
			for (;;) {
				const quote = text.indexOf('"', at);
				if (quote === -1) {
					// A quote never closed: the rest is this cell's.
					cell += text.slice(at);
					at = text.length;
					break;
				}
				cell += text.slice(at, quote);
				at = quote + 1;
				if (text[at] !== '"') break;
				cell += '"';
				at++;
			}
		}
		let stop = at;
		while (stop < text.length && text[stop] !== separator && text[stop] !== "\n" && text[stop] !== "\r") stop++;
		row.push(cell + text.slice(at, stop));
		if (++count > CELLS_MAX) throw new DocumentFailure("too-large", "the table has too many cells");
		if (text[stop] === separator) {
			at = stop + 1;
			continue;
		}
		end();
		if (stop >= text.length) break;
		at = stop + (text[stop] === "\r" && text[stop + 1] === "\n" ? 2 : 1);
	}
	return rows;
}

/** `text` as the number it writes plainly; `undefined` for any other text, one with leading zeros (a code) among them. */
export function plainNumber(text: string): number | undefined {
	if (!/^\s*[-+]?(?:0|[1-9]\d*)?(?:\.\d+)?(?:e[-+]?\d+)?\s*$/i.test(text) || !/\d/.test(text)) return undefined;
	const number = Number(text);
	// Past what a number holds exactly, an account number or an id would change.
	return Number.isFinite(number) && Math.abs(number) <= Number.MAX_SAFE_INTEGER ? number : undefined;
}

/** Table `bytes` as a workbook of one sheet, named `name`. */
export function openTable(bytes: Uint8Array, name: string): Workbook {
	const { rows } = readTable(bytes);
	const sheet = { name, hidden: false, part: "table", size: bytes.length };
	return {
		sheets: [sheet],
		read: (_sheet, wanted = {}): SheetWindow => {
			const gathered = gathering(wanted);
			for (const [row, cells] of rows.entries())
				for (const [column, text] of cells.entries())
					if (text !== "" && gathered.wants(row, column, false))
						gathered.add(row, { column, ...valued(text) } satisfies SheetCell);
			return gathered.window();
		},
	};
}

function valued(text: string): { readonly value: CellValue; readonly text: string } {
	return { value: plainNumber(text) ?? text, text };
}
