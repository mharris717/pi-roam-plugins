// What the readers make of a document, and the viewers and the Markdown writer draw: plain data, no XML.

import type { Picture } from "./package-file.ts";

/** A stretch of text in one look, or a picture in the line. Colours are `#rrggbb`. */
export type Run = {
	readonly text: string;
	readonly bold?: boolean;
	readonly italic?: boolean;
	readonly underline?: boolean;
	readonly strike?: boolean;
	readonly position?: "super" | "sub";
	readonly color?: string;
	readonly highlight?: string;
	/** Its size in points. */
	readonly size?: number;
	readonly link?: string;
	/** The label of the note it refers to. */
	readonly note?: string;
	readonly picture?: PlacedPicture;
};

/** A picture with its alternative text and its size in CSS pixels, where the document says them. */
export type PlacedPicture = Picture & { readonly alt?: string; readonly width?: number; readonly height?: number };

export type Align = "start" | "center" | "end" | "justify";

/** A list item's place: its level from 0 and its marker as the document counts it ("2.1.", "•"). */
export type ListItem = { readonly level: number; readonly marker: string };

/** A paragraph: a heading when it has a `heading` level (1 to 6), a list item when it has `list`. */
export type Paragraph = {
	readonly kind: "paragraph";
	readonly runs: readonly Run[];
	readonly heading?: number;
	readonly list?: ListItem;
	readonly align?: Align;
};

/** A table cell: what it holds, and the columns and rows it spans when more than one. */
export type Cell = {
	readonly blocks: readonly Block[];
	readonly columns?: number;
	readonly rows?: number;
	readonly fill?: string;
};

export type Table = {
	readonly kind: "table";
	readonly rows: readonly (readonly Cell[])[];
	/** What the table is when it is a chart's data. */
	readonly caption?: string;
	/** The chart itself, where it is of a form that is drawn. */
	readonly chart?: Chart;
};

/** A series of a chart: one value per category, `undefined` where it has none; a scatter's `across` its other axis. */
export type Series = {
	readonly name: string;
	readonly form: "bar" | "line" | "area" | "scatter" | "pie";
	readonly color: string;
	readonly values: readonly (number | undefined)[];
	readonly across?: readonly (number | undefined)[];
	/** Whether a line joins a scatter's points. */
	readonly joined?: boolean;
	/** A pie's colours, by category. */
	readonly colors?: readonly string[];
};

export type Chart = {
	readonly title?: string;
	readonly categories: readonly string[];
	readonly series: readonly Series[];
	/** Whether its bars lie down. */
	readonly lying: boolean;
	readonly stacked?: "sum" | "share";
	/** The ends of its value axis, where the chart sets them. */
	readonly min?: number;
	readonly max?: number;
	/** The number format of its values. */
	readonly pattern: string;
	readonly legend: boolean;
	/** What stands at its marks. */
	readonly labels?: "value" | "share";
	/** How much of a pie's radius is left open. */
	readonly hole?: number;
};

export type Block = Paragraph | Table | { readonly kind: "page-break" };

/** A footnote or endnote, by the label its reference shows. */
export type Note = { readonly label: string; readonly blocks: readonly Block[] };

/** A reviewer's comment, and the text it is on. */
export type Comment = { readonly author: string; readonly text: string; readonly on: string };

/** `items` with their places as keys: a document read never changes, so an item's place is its identity. */
export function keyed<T>(items: readonly T[]): { readonly key: string; readonly item: T }[] {
	return items.map((item, at) => ({ key: String(at), item }));
}

/** `runs` as plain text. */
export function runsText(runs: readonly Run[]): string {
	return runs.map((run) => run.text).join("");
}

/** `blocks` as plain text, a line per paragraph. */
export function blocksText(blocks: readonly Block[]): string {
	return blocks
		.flatMap((block): string[] => {
			if (block.kind === "paragraph") return [runsText(block.runs)];
			if (block.kind === "table")
				return block.rows.map((row) => row.map((cell) => blocksText(cell.blocks)).join("\t"));
			return [];
		})
		.join("\n");
}
