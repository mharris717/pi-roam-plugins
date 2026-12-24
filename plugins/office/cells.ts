// A workbook's sheets and cells as every spreadsheet format gives them (XLSX, ODS, CSV), and the names of cells and
// ranges. A sheet is read a window at a time.

import { DocumentFailure } from "./failure.ts";

/** Excel's own bounds. */
export const ROWS_MAX = 1_048_576;
export const COLUMNS_MAX = 16_384;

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
	/** How many formulas the sheet holds, and how many of its rows hold cells: all of them, not the window's. */
	readonly formulas: number;
	readonly filled: number;
};

/** What to read of a sheet: a rectangle of it, and at most `rows` rows that hold cells. */
export type Wanted = Partial<Range> & { readonly rows?: number };

/** A sheet, `part` telling it from the workbook's others, and `size` how much is scanned to read it (about its bytes). */
export type Sheet = {
	readonly name: string;
	readonly hidden: boolean;
	readonly part: string;
	readonly size: number;
};

export type Workbook = {
	readonly sheets: readonly Sheet[];
	readonly read: (sheet: Sheet, wanted?: Wanted) => SheetWindow;
};

/** The most cells kept at once, so a hostile file can't fill the memory. */
const CELLS_KEPT = 2_000_000;

/** Gathers the cells of a sheet, given in the order of their rows, into the window `wanted`. */
export function gathering({ top = 0, left = 0, bottom = ROWS_MAX - 1, right = COLUMNS_MAX - 1, rows: most }: Wanted) {
	const rows: { readonly row: number; readonly cells: SheetCell[] }[] = [];
	const merges: Range[] = [];
	const widths = new Map<number, number>();
	let used: Range | undefined;
	let formulas = 0;
	let filled = 0;
	let last = -1;
	let kept = 0;
	return {
		merges,
		widths,
		/** Whether the window takes a cell at `row` and `column`, which holds something. */
		wants: (row: number, column: number, formula: boolean): boolean => {
			used = {
				top: Math.min(used?.top ?? row, row),
				left: Math.min(used?.left ?? column, column),
				bottom: Math.max(used?.bottom ?? row, row),
				right: Math.max(used?.right ?? column, column),
			};
			if (formula) formulas++;
			if (row !== last) filled++;
			last = row;
			if (row < top || row > bottom || column < left || column > right) return false;
			return most === undefined || rows.length < most || rows.at(-1)?.row === row;
		},
		add: (row: number, cell: SheetCell): void => {
			if (++kept > CELLS_KEPT) throw new DocumentFailure("too-large", "the sheet has too many cells");
			const at = rows.at(-1);
			if (at?.row === row) at.cells.push(cell);
			else rows.push({ row, cells: [cell] });
		},
		window: (): SheetWindow => ({ rows, merges, widths, formulas, filled, ...(used === undefined ? {} : { used }) }),
	};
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
