// OpenDocument spreadsheets (LibreOffice's own): every sheet stands in one part, `content.xml`, scanned for the sheet and
// the window asked for. Its cells come with the text they show; equal cells and rows are written once with a count.

import { type CellValue, COLUMNS_MAX, gathering, ROWS_MAX, type Sheet, type Wanted, type Workbook } from "./cells.ts";
import { DocumentFailure } from "./failure.ts";
import type { PackageFile } from "./package-file.ts";
import { localName, scanXml } from "./xml.ts";

/** The most cells that repeat a filled one are written out: more is no spreadsheet a person made. */
const REPEATED_MAX = 2_000_000;

/** Opens the OpenDocument spreadsheet `file`. */
export function openOpenSheet(file: PackageFile): Workbook {
	const content = file.text(file.main);
	if (content === undefined) throw new DocumentFailure("damaged", "the document is damaged: its content is missing");
	const { sheets, places, widths } = sheetsIn(content);
	return {
		sheets,
		read: (sheet, wanted) => {
			const { start, end } = places[Number(sheet.part)] ?? { start: 0, end: 0 };
			return readSheet(`<sheet>${content.slice(start, end)}</sheet>`, widths, wanted ?? {});
		},
	};
}

/** An element's attributes by their local names; the first counts where LibreOffice repeats one as its own. */
type Attributes = Readonly<Record<string, string | undefined>>;

function localNamed(attributes: Readonly<Record<string, string>>): Attributes {
	const named: Record<string, string> = Object.create(null);
	for (const key in attributes) named[localName(key)] ??= attributes[key] ?? "";
	return named;
}

/**
 * The sheets of `content`, `part` their place, one hidden by its style; where in it each one's rows stand; and the
 * widths of the column styles, in characters.
 */
function sheetsIn(content: string) {
	const sheets: Omit<Sheet, "size">[] = [];
	const places: { start: number; end: number }[] = [];
	const widths = new Map<string, number>();
	const hidden = new Set<string>();
	let style = "";
	let depth = 0;
	scanXml(content, {
		open: (name, written, end) => {
			const attributes = localNamed(written);
			if (name === "style") style = attributes.name ?? "";
			else if (name === "table-properties" && attributes.display === "false") hidden.add(style);
			else if (name === "table-column-properties") {
				const width = characters(attributes["column-width"]);
				if (width !== undefined) widths.set(style, width);
			} else if (name === "table" && depth++ === 0) {
				sheets.push({
					name: attributes.name ?? "",
					hidden: hidden.has(attributes["style-name"] ?? ""),
					part: String(sheets.length),
				});
				places.push({ start: end, end });
			}
		},
		close: (name, end) => {
			if (name !== "table" || --depth > 0) return;
			const place = places.at(-1);
			// Up to its closing tag; a table without content has none.
			if (place !== undefined) place.end = Math.max(place.start, content.lastIndexOf("</", end - 1));
		},
		text: () => {},
	});
	const sized = sheets.map((sheet, at): Sheet => {
		const { start, end } = places[at] ?? { start: 0, end: 0 };
		return { ...sheet, size: end - start };
	});
	return { sheets: sized, places, widths };
}

/** The window `wanted` of the sheet whose rows are `content`. */
function readSheet(content: string, widths: ReadonlyMap<string, number>, wanted: Wanted) {
	const sheet = gathering(wanted);
	/** How deep in other tables: a sheet may hold some in its drawings, whose cells are not its own. */
	let depth = 0;
	let column = 0;
	let width = 0;
	let row = 0;
	let rows = 1;
	let repeated = 0;
	let cells: { readonly column: number; readonly count: number; readonly cell: Filled }[] = [];
	let cell: { attributes: Attributes; covered: boolean; lines: string[] } | undefined;
	/** How deep in what a cell carries beside its text: a comment, a drawing. */
	let beside = 0;
	let inText = 0;

	const write = (text: string) => {
		if (cell !== undefined && inText > 0 && depth === 0 && beside === 0) cell.lines[cell.lines.length - 1] += text;
	};

	scanXml(content, {
		open: (name, written) => {
			const attributes = localNamed(written);
			if (name === "table") depth++;
			if (depth > 0) return;
			if (name === "annotation" || name === "shapes" || name === "frame" || name === "custom-shape") beside++;
			if (beside > 0) return;
			switch (name) {
				case "table-column": {
					const count = counted(attributes, "number-columns-repeated");
					const wide = widths.get(attributes["style-name"] ?? "");
					const hidden = attributes.visibility === "collapse";
					// The last column's style often runs to the sheet's edge: only the columns a window may show are kept.
					for (let next = width; next < Math.min(width + count, 1_024); next++)
						if (hidden || wide !== undefined) sheet.widths.set(next, hidden ? 0 : (wide ?? 10));
					width += count;
					break;
				}
				case "table-row":
					rows = counted(attributes, "number-rows-repeated");
					column = 0;
					cells = [];
					break;
				case "table-cell":
				case "covered-table-cell":
					cell = { attributes, covered: name !== "table-cell", lines: [] };
					break;
				case "p":
					if (inText++ === 0) cell?.lines.push("");
					break;
				case "s":
					write(" ".repeat(Math.min(1_000, Number(attributes.c ?? 1) || 1)));
					break;
				case "tab":
					write("\t");
					break;
				case "line-break":
					write("\n");
					break;
			}
		},
		close: (name) => {
			if (name === "table") depth--;
			else if (depth > 0) return;
			else if (name === "annotation" || name === "shapes" || name === "frame" || name === "custom-shape") beside--;
			else if (beside > 0) return;
			else if (name === "p") inText--;
			else if (name === "table-cell" || name === "covered-table-cell") {
				if (cell === undefined) return;
				const { attributes, covered, lines } = cell;
				const count = counted(attributes, "number-columns-repeated");
				const filled = filledBy(attributes, lines.join("\n"));
				if (filled !== undefined) cells.push({ column, count, cell: filled });
				const [across, down] = [
					counted(attributes, "number-columns-spanned"),
					counted(attributes, "number-rows-spanned"),
				];
				if (!covered && (across > 1 || down > 1) && sheet.merges.length < REPEATED_MAX)
					sheet.merges.push({ top: row, left: column, bottom: row + down - 1, right: column + across - 1 });
				column += count;
				cell = undefined;
			} else if (name === "table-row") {
				if (cells.length > 0)
					for (let next = row; next < Math.min(row + rows, ROWS_MAX); next++)
						for (const { column: first, count, cell: filled } of cells)
							for (let place = first; place < Math.min(first + count, COLUMNS_MAX); place++) {
								if ((next > row || place > first) && ++repeated > REPEATED_MAX)
									throw new DocumentFailure("too-large", "the sheet has too many cells");
								if (sheet.wants(next, place, filled.formula !== undefined))
									sheet.add(next, { column: place, ...filled });
							}
				row += rows;
			}
		},
		text: write,
	});
	return sheet.window();
}

type Filled = { readonly value: CellValue; readonly text: string; readonly formula?: string };

/** The cell its `attributes` and shown `text` make; `undefined` for an empty one. */
function filledBy(attributes: Attributes, text: string): Filled | undefined {
	const formula = formulaOf(attributes.formula);
	const value = cellValue(attributes, text);
	if (value === "" && formula === undefined) return undefined;
	return { value, text: text === "" ? String(value) : text, ...(formula === undefined ? {} : { formula }) };
}

function cellValue(attributes: Attributes, text: string): CellValue {
	switch (attributes["value-type"]) {
		case "float":
		case "percentage":
		case "currency": {
			const number = Number(attributes.value);
			return Number.isFinite(number) ? number : text;
		}
		case "boolean":
			return attributes["boolean-value"] === "true";
		case "date":
			return attributes["date-value"] ?? text;
		case "time":
			return clockTime(attributes["time-value"]) ?? text;
		default:
			return attributes["string-value"] ?? text;
	}
}

/** Duration `value` ("PT09H30M00S") as a time of day where it is one, as an XLSX cell gives it. */
function clockTime(value: string | undefined): string | undefined {
	const [, hours, minutes, seconds] = /^PT(\d+)H(\d+)M(\d+)(?:[.,]\d+)?S$/.exec(value ?? "") ?? [];
	if (hours === undefined || minutes === undefined || seconds === undefined || Number(hours) > 23) return undefined;
	return [hours, minutes, seconds].map((part) => part.padStart(2, "0")).join(":");
}

/** Formula `written` ("of:=SUM([.B2:.B4])") as Excel writes it ("SUM(B2:B4)"). */
function formulaOf(written: string | undefined): string | undefined {
	const formula = written?.replace(/^[a-z]+:/i, "").replace(/^=/, "");
	if (!formula) return undefined;
	return formula.replace(/"(?:[^"]|"")*"|\[([^\]]*)\]/g, (match, reference: string | undefined) =>
		// `[.B2]` is a cell of this sheet, `[$Costs.B2]` one of another; a range names its sheet once.
		reference === undefined
			? match
			: reference
					.split(":")
					.map((part, index) => {
						const dot = part.lastIndexOf(".");
						const sheet = part.slice(0, Math.max(0, dot)).replace(/^\$/, "");
						return `${sheet === "" || index > 0 ? "" : `${sheet}!`}${part.slice(dot + 1)}`;
					})
					.join(":"),
	);
}

function counted(attributes: Attributes, name: string): number {
	const count = Number(attributes[name] ?? 1);
	return Number.isInteger(count) && count > 0 ? Math.min(count, ROWS_MAX) : 1;
}

/** Length `written` ("2.26cm") as a width in characters of the grid's type. */
function characters(written: string | undefined): number | undefined {
	const [, number, unit] = /^([\d.]+)(cm|mm|in|pt|pc|px)$/.exec(written ?? "") ?? [];
	const points = Number(number) * (POINTS[unit ?? ""] ?? Number.NaN);
	return Number.isFinite(points) ? points / 5.25 : undefined;
}

const POINTS: Readonly<Record<string, number>> = { cm: 28.35, mm: 2.835, in: 72, pt: 1, pc: 12, px: 0.75 };
