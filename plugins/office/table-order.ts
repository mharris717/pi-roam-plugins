// The order and the choice of a table's rows in its grid: sorted by a column as a person expects, numbers by size and
// texts by the alphabet, and filtered by what its cells hold. Only the view changes, never the file.

/** Rows sorted by `column`, from the smallest up or down. */
export type Sorting = { readonly column: number; readonly down: boolean };

/** A row with its place in the file, from 0. */
export type PlacedRow = { readonly at: number; readonly cells: readonly string[] };

/** `text` as the number a person reads in it: with thousands, a currency, a percent sign, or brackets for a minus. */
export function readNumber(text: string): number | undefined {
	const shown = text.trim();
	if (shown === "" || !/\d/.test(shown)) return undefined;
	const bracketed = /^\((.*)\)$/.exec(shown);
	const bare = (bracketed?.[1] ?? shown).replace(/^([-+]?)\s*[$€£¥]\s*/, "$1").replace(/\s*[$€£¥%]$/, "");
	const plain = /^[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(bare) ? bare.replaceAll(",", "") : bare;
	if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(plain)) return undefined;
	const number = Number(plain);
	if (!Number.isFinite(number)) return undefined;
	return bracketed === null ? number : -number;
}

const LETTERS = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** `rows` sorted: numbers before texts, empty cells last in either direction, equal ones as they stood. */
export function sortedRows(rows: readonly PlacedRow[], sorting: Sorting | undefined): readonly PlacedRow[] {
	if (sorting === undefined) return rows;
	const { column, down } = sorting;
	const keyed = rows.map((row) => {
		const text = row.cells[column]?.trim() ?? "";
		return { row, text, number: readNumber(text) };
	});
	const turn = down ? -1 : 1;
	keyed.sort((one, other) => {
		if (one.text === "" || other.text === "") return Number(one.text === "") - Number(other.text === "");
		if (one.number !== undefined && other.number !== undefined) return turn * (one.number - other.number);
		if (one.number !== undefined || other.number !== undefined) return turn * (one.number !== undefined ? -1 : 1);
		return turn * LETTERS.compare(one.text, other.text);
	});
	return keyed.map(({ row }) => row);
}

/**
 * Whether a cell passes the filter `asked`: `>10`, `<=2026-01-31`, `=done` and `!=done` compare, anything else is
 * looked for in the cell, in any case.
 */
export function filterOf(asked: string): ((cell: string) => boolean) | undefined {
	const wanted = asked.trim().toLowerCase();
	if (wanted === "") return undefined;
	const [, sign, rest = ""] = /^(>=|<=|!=|=|>|<)\s*(.*)$/.exec(wanted) ?? [];
	if (sign === undefined) return (cell) => cell.toLowerCase().includes(wanted);
	if (sign === "=") return (cell) => same(cell, rest);
	if (sign === "!=") return (cell) => !same(cell, rest);
	// A comparison still being typed leaves every row.
	if (rest === "") return undefined;
	const number = readNumber(rest);
	return (cell) => {
		const shown = cell.trim().toLowerCase();
		if (shown === "") return false;
		const own = readNumber(shown);
		if ((own === undefined) !== (number === undefined)) return false;
		const order = own !== undefined && number !== undefined ? own - number : LETTERS.compare(shown, rest);
		if (order === 0) return sign === ">=" || sign === "<=";
		return order > 0 === sign.startsWith(">");
	};
}

function same(cell: string, wanted: string): boolean {
	const shown = cell.trim().toLowerCase();
	if (shown === wanted) return true;
	const [own, number] = [readNumber(shown), readNumber(wanted)];
	return own !== undefined && own === number;
}

/** The `rows` with `search` in any cell, whose cells pass their column's filter in `filters`. */
export function filteredRows(
	rows: readonly PlacedRow[],
	search: string,
	filters: ReadonlyMap<number, string>,
): readonly PlacedRow[] {
	const anywhere = search.trim().toLowerCase();
	const tests = [...filters].flatMap(([column, asked]) => {
		const passes = filterOf(asked);
		return passes === undefined ? [] : [{ column, passes }];
	});
	if (anywhere === "" && tests.length === 0) return rows;
	return rows.filter(
		({ cells }) =>
			tests.every(({ column, passes }) => passes(cells[column] ?? "")) &&
			(anywhere === "" || cells.some((cell) => cell.toLowerCase().includes(anywhere))),
	);
}

/** Whether the first of `rows` names the columns: all its cells are filled, differ, and hold no number or date. */
export function hasHead(rows: readonly (readonly string[])[]): boolean {
	const [first, second] = rows;
	if (first === undefined || second === undefined) return false;
	const names = first.map((cell) => cell.trim().toLowerCase());
	if (new Set(names).size !== names.length) return false;
	return names.every((name) => name !== "" && readNumber(name) === undefined && !/^\d{4}-\d{2}-\d{2}/.test(name));
}

/**
 * Where a column of the rows `before` is in the rows `after`, `undefined` for one that is gone: by the name in the first
 * row where that is `headed` (the second of two with one name stays the second), else by its place.
 */
export function movedColumns(
	before: readonly (readonly string[])[],
	after: readonly (readonly string[])[],
	headed: boolean,
): (column: number) => number | undefined {
	if (!headed) return (column) => (after.some((row) => row.length > column) ? column : undefined);
	const namesOf = (rows: readonly (readonly string[])[]) => {
		const times = new Map<string, number>();
		return (rows[0] ?? []).map((cell) => {
			const name = cell.trim();
			const time = times.get(name) ?? 0;
			times.set(name, time + 1);
			return `${time} ${name}`;
		});
	};
	const [old, places] = [namesOf(before), new Map(namesOf(after).map((name, at) => [name, at]))];
	return (column) => {
		const name = old[column];
		return name === undefined ? undefined : places.get(name);
	};
}
