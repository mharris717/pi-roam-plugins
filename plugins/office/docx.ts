// Word documents: the body as headings, paragraphs, list items and tables, with its notes and comments. The text is the
// document as it reads with its tracked changes accepted; hidden text is left out.

import { chartTable } from "./chart.ts";
import type { Align, Block, Cell, Comment, Note, Paragraph, PlacedPicture, Run } from "./model.ts";
import { blocksText } from "./model.ts";
import { numberingOf } from "./numbering.ts";
import { type PackageFile, pictureOf, type Relation, safeLink } from "./package-file.ts";
import { colorsOf } from "./pptx.ts";
import {
	attribute,
	childOf,
	childrenOf,
	descendantsOf,
	type Element,
	numberOf,
	relationId,
	textOf,
	toggle,
} from "./xml.ts";

/** A Word document as read. */
export type WordDocument = {
	readonly blocks: readonly Block[];
	readonly notes: readonly Note[];
	readonly comments: readonly Comment[];
	/** The texts of its page headers and footers, each once. */
	readonly margins: readonly string[];
};

/** The look a run gets from its styles and its own properties. */
type Look = Omit<Run, "text" | "note" | "picture" | "link"> & { readonly hidden?: boolean };

/** A paragraph's properties, from its styles and its own. */
type Shape = {
	readonly heading?: number;
	readonly align?: Align;
	readonly list?: string;
	readonly level?: number;
	/** How deep the style's name nests it: "List Bullet 2" is a list of its own that stands below another. */
	readonly nested?: number;
	/** The look its style gives its runs. */
	readonly look: Look;
};

/** EMU (English Metric Units) in a CSS pixel. */
const EMU_PER_PIXEL = 9525;

/** Reads Word document `file`. */
export function readWord(file: PackageFile): WordDocument {
	const styles = stylesOf(file.xml(file.related(file.main, "styles") ?? ""));
	const numbering = numberingOf(file.xml(file.related(file.main, "numbering") ?? ""));
	const labels = new Map<string, string>();
	/** The comments whose range is open, with the text it covered so far. */
	const covered = new Map<string, string>();
	const covering = new Set<string>();

	/** Reads the blocks of one part, whose relationships its links and pictures name. */
	const reader = (part: string) => {
		const relations = file.relations(part);

		const blocksIn = (container: Element): Block[] => {
			const blocks: Block[] = [];
			for (const child of contentOf(container)) {
				if (child.name === "p") blocks.push(...paragraphIn(child));
				else if (child.name === "tbl") blocks.push({ kind: "table", rows: rowsIn(child) });
				else if (child.name === "commentRangeStart") covering.add(attribute(child, "id") ?? "");
				else if (child.name === "commentRangeEnd") covering.delete(attribute(child, "id") ?? "");
			}
			return blocks;
		};

		/** A paragraph, after what it holds that is no text: a chart's data, a text box; and a page break in it. */
		const paragraphIn = (element: Element): Block[] => {
			const properties = childOf(element, "pPr");
			const shape = styles.shape(properties);
			const runs: Run[] = [];
			const beside: Block[] = [];
			let breaks = false;
			const add = (text: string, look: Look, more: Partial<Run> = {}) => {
				const { hidden, ...shown } = look;
				if (hidden) return;
				runs.push({ ...shown, ...more, text });
				for (const id of covering) covered.set(id, (covered.get(id) ?? "") + text);
			};

			const visit = (container: Element, link: string | undefined) => {
				for (const child of contentOf(container)) {
					switch (child.name) {
						case "r":
							runIn(child, link);
							break;
						case "hyperlink":
							visit(child, linkOf(relations, relationId(child)) ?? link);
							break;
						case "fldSimple":
							visit(child, link);
							break;
						case "oMath":
						case "oMathPara":
							add(descendantsOf(child, "t").map(textOf).join(""), {});
							break;
						case "commentRangeStart":
							covering.add(attribute(child, "id") ?? "");
							break;
						case "commentRangeEnd":
							covering.delete(attribute(child, "id") ?? "");
							break;
					}
				}
			};

			const runIn = (run: Element, link: string | undefined) => {
				const look = { ...shape.look, ...styles.look(childOf(run, "rPr")) };
				const linked = link === undefined ? {} : { link };
				for (const child of contentOf(run)) {
					switch (child.name) {
						case "t":
							add(textOf(child), look, linked);
							break;
						case "tab":
						case "ptab":
							add("\t", look, linked);
							break;
						case "noBreakHyphen":
							add("\u2011", look, linked);
							break;
						case "sym":
							add(symbolOf(child), look, linked);
							break;
						case "br":
							if (attribute(child, "type") === "page") breaks = true;
							else add("\n", look, linked);
							break;
						case "cr":
							add("\n", look, linked);
							break;
						case "footnoteReference":
						case "endnoteReference": {
							const key = `${child.name === "footnoteReference" ? "footnote" : "endnote"} ${attribute(child, "id")}`;
							const label = labels.get(key) ?? String(labels.size + 1);
							labels.set(key, label);
							runs.push({ text: "", note: label });
							break;
						}
						case "drawing":
						case "pict":
						case "object":
							drawingIn(child, linked);
							break;
					}
				}
			};

			const drawingIn = (drawing: Element, linked: { readonly link?: string }) => {
				const picture = pictureIn(drawing, relations);
				if (picture !== undefined) runs.push({ ...linked, text: "", picture });
				for (const chart of descendantsOf(drawing, "chart")) {
					const relation = relations.get(relationId(chart) ?? "");
					const table = relation === undefined ? undefined : chartTable(file, relation.target, themeColors(file));
					if (table !== undefined) beside.push(table);
				}
				for (const box of boxesIn(drawing)) beside.push(...blocksIn(box));
			};

			visit(element, undefined);
			const list = shape.list === undefined ? undefined : numbering.next(shape.list, shape.level ?? 0);
			const paragraph: Paragraph = {
				kind: "paragraph",
				runs: joined(runs),
				...(shape.heading === undefined ? {} : { heading: shape.heading }),
				...(shape.align === undefined ? {} : { align: shape.align }),
				...(list === undefined ? {} : { list: { ...list, level: Math.max(list.level, shape.nested ?? 0) } }),
			};
			return [...(breaks ? [{ kind: "page-break" } as const] : []), paragraph, ...beside];
		};

		const rowsIn = (table: Element): Cell[][] => {
			type Open = { -readonly [Key in keyof Cell]: Cell[Key] };
			const rows: Open[][] = [];
			/** The cell spanning down into each column. */
			const above = new Map<number, Open>();
			for (const row of contentOf(table)) {
				if (row.name !== "tr") continue;
				const cells: Open[] = [];
				let column = numberOf(childOf(row, "trPr", "gridBefore"), "val") ?? 0;
				for (const element of contentOf(row)) {
					if (element.name !== "tc") continue;
					const properties = childOf(element, "tcPr");
					const columns = Math.min(64, Math.max(1, numberOf(childOf(properties, "gridSpan"), "val") ?? 1));
					const merge = childOf(properties, "vMerge");
					const spanning = above.get(column);
					if (merge !== undefined && attribute(merge, "val") !== "restart" && spanning !== undefined) {
						spanning.rows = (spanning.rows ?? 1) + 1;
					} else {
						const fill = colorOf(attribute(childOf(properties, "shd"), "fill"));
						const cell: Open = {
							blocks: blocksIn(element),
							...(columns === 1 ? {} : { columns }),
							...(fill === undefined ? {} : { fill }),
						};
						cells.push(cell);
						if (merge === undefined) above.delete(column);
						else above.set(column, cell);
					}
					column += columns;
				}
				rows.push(cells);
			}
			return rows;
		};
		return blocksIn;
	};

	const body = childOf(file.xml(file.main), "body");
	const blocks = body === undefined ? [] : reader(file.main)(body);
	return {
		blocks,
		notes: notesIn(file, labels, reader),
		comments: commentsIn(file, covered, reader),
		margins: marginsIn(file, reader),
	};
}

/** Reads the blocks of a part's element (see `readWord`). */
type Reader = (part: string) => (container: Element) => Block[];

/** The notes referred to, by label in the order of their references. */
function notesIn(file: PackageFile, labels: ReadonlyMap<string, string>, reader: Reader): Note[] {
	const notes: Note[] = [];
	for (const kind of ["footnote", "endnote"]) {
		const part = file.related(file.main, `${kind}s`);
		if (part === undefined) continue;
		const read = reader(part);
		for (const element of childrenOf(file.xml(part), kind)) {
			const label = labels.get(`${kind} ${attribute(element, "id")}`);
			if (label !== undefined) notes.push({ label, blocks: read(element) });
		}
	}
	return notes.sort((a, b) => Number(a.label) - Number(b.label));
}

function commentsIn(file: PackageFile, covered: ReadonlyMap<string, string>, reader: Reader): Comment[] {
	const part = file.related(file.main, "comments");
	if (part === undefined) return [];
	const read = reader(part);
	return childrenOf(file.xml(part), "comment").map((element) => ({
		author: attribute(element, "author") ?? "",
		text: blocksText(read(element)).trim(),
		on: (covered.get(attribute(element, "id") ?? "") ?? "").trim(),
	}));
}

function marginsIn(file: PackageFile, reader: Reader): string[] {
	const texts = new Set<string>();
	for (const { type, target, external } of file.relations(file.main).values()) {
		if ((type !== "header" && type !== "footer") || external) continue;
		const root = file.xml(target);
		const text = root === undefined ? "" : blocksText(reader(target)(root)).trim();
		if (text !== "") texts.add(text);
	}
	return [...texts];
}

/**
 * `container`'s elements with what only wraps them opened: content controls, insertions, smart tags; of alternatives,
 * the first; deletions left out.
 */
function* contentOf(container: Element): Generator<Element> {
	for (const child of childrenOf(container)) {
		switch (child.name) {
			case "sdt": {
				const content = childOf(child, "sdtContent");
				if (content !== undefined) yield* contentOf(content);
				break;
			}
			case "ins":
			case "moveTo":
			case "smartTag":
			case "customXml":
				yield* contentOf(child);
				break;
			case "AlternateContent": {
				const chosen = childOf(child, "Choice") ?? childOf(child, "Fallback");
				if (chosen !== undefined) yield* contentOf(chosen);
				break;
			}
			case "del":
			case "moveFrom":
				break;
			default:
				yield child;
		}
	}
}

/** The text boxes of `drawing`, outermost only. */
function boxesIn(drawing: Element): Element[] {
	return childrenOf(drawing).flatMap((child) => (child.name === "txbxContent" ? [child] : boxesIn(child)));
}

/** The picture `drawing` shows, a DrawingML or an older VML one. */
function pictureIn(drawing: Element, relations: ReadonlyMap<string, Relation>): PlacedPicture | undefined {
	const id =
		relationId(descendantsOf(drawing, "blip")[0], "embed") ?? relationId(descendantsOf(drawing, "imagedata")[0]);
	const picture = pictureOf(relations, id);
	if (picture === undefined) return undefined;
	const extent = descendantsOf(drawing, "extent")[0];
	const [width, height] = [numberOf(extent, "cx"), numberOf(extent, "cy")];
	const named = descendantsOf(drawing, "docPr")[0];
	const alt = attribute(named, "descr") || attribute(named, "title");
	return {
		...picture,
		...(alt ? { alt } : {}),
		...(width && height
			? { width: Math.round(width / EMU_PER_PIXEL), height: Math.round(height / EMU_PER_PIXEL) }
			: {}),
	};
}

/** The address relationship `id` links to outside the file. */
export function linkOf(relations: ReadonlyMap<string, Relation>, id: string | undefined): string | undefined {
	const relation = id === undefined ? undefined : relations.get(id);
	return relation?.external ? safeLink(relation.target) : undefined;
}

/** A symbol character: its own, or a bullet for one only its symbol font can draw (the private use area) or none has. */
function symbolOf(symbol: Element): string {
	const code = Number.parseInt(attribute(symbol, "char") ?? "", 16);
	return !(code <= 0x10ffff) || (code >= 0xe000 && code <= 0xf8ff) ? "•" : String.fromCodePoint(code);
}

/** `runs` with neighbours of one look as one. */
export function joined(runs: readonly Run[]): Run[] {
	const result: Run[] = [];
	let last = "";
	for (const run of runs) {
		const { text, ...look } = run;
		const key = JSON.stringify(look);
		const before = result.at(-1);
		if (before !== undefined && key === last && run.picture === undefined && run.note === undefined)
			result[result.length - 1] = { ...before, text: before.text + text };
		else result.push(run);
		last = key;
	}
	return result;
}

/** The styles of `styles.xml`'s root: what a paragraph's or a run's properties mean with the styles they name. */
function stylesOf(root: Element | undefined) {
	const styles = new Map<string, Element>();
	let normal: string | undefined;
	for (const style of childrenOf(root, "style")) {
		const id = attribute(style, "styleId");
		if (id === undefined) continue;
		styles.set(id, style);
		if (attribute(style, "type") === "paragraph" && attribute(style, "default") === "1") normal = id;
	}
	/** Style `id` and those it is based on, the furthest first. */
	const chain = (id: string | undefined): Element[] => {
		const found: Element[] = [];
		for (let at = id; at !== undefined; ) {
			const style = styles.get(at);
			if (style === undefined || found.includes(style)) break;
			found.unshift(style);
			at = attribute(childOf(style, "basedOn"), "val");
		}
		return found;
	};
	const look = (properties: Element | undefined): Look => {
		const named = chain(attribute(childOf(properties, "rStyle"), "val")).map((style) =>
			lookIn(childOf(style, "rPr")),
		);
		return Object.assign({}, ...named, lookIn(properties));
	};
	const shapes = new Map<string, Shape>();
	const styleShape = (id: string): Shape => {
		const known = shapes.get(id);
		if (known !== undefined) return known;
		let shape: Shape = { look: {} };
		for (const style of chain(id))
			shape = {
				...shape,
				...shapeIn(childOf(style, "pPr")),
				...namedIn(style),
				look: { ...shape.look, ...lookIn(childOf(style, "rPr")) },
			};
		// A heading's level says its look, but its colour.
		const { color } = shape.look;
		if (shape.heading !== undefined) shape = { ...shape, look: color === undefined ? {} : { color } };
		shapes.set(id, shape);
		return shape;
	};
	return {
		look,
		shape: (properties: Element | undefined): Shape => {
			const id = attribute(childOf(properties, "pStyle"), "val") ?? normal;
			const shape = id === undefined ? { look: {} } : styleShape(id);
			const own = { ...shape, ...shapeIn(properties) };
			// Numbering 0 takes a style's list away.
			if (own.list !== "0") return own;
			const { list: _, ...unlisted } = own;
			return unlisted;
		},
	};
}

/** What style `style` is by its name, which every language's Word stores in English. */
function namedIn(style: Element): Pick<Shape, "heading" | "nested"> {
	const name = (attribute(childOf(style, "name"), "val") ?? "").toLowerCase();
	if (name === "title") return { heading: 1 };
	const nested = /^list (?:bullet|number) ([2-5])$/.exec(name)?.[1];
	if (nested !== undefined) return { nested: Number(nested) - 1 };
	const level = /^heading ([1-9])$/.exec(name)?.[1];
	return level === undefined ? {} : { heading: Math.min(6, Number(level)) };
}

/** What paragraph properties `properties` say themselves. */
function shapeIn(properties: Element | undefined): Omit<Shape, "look"> {
	const align = ALIGNS.get(attribute(childOf(properties, "jc"), "val") ?? "");
	const outline = numberOf(childOf(properties, "outlineLvl"), "val");
	const numbered = childOf(properties, "numPr");
	const list = attribute(childOf(numbered, "numId"), "val");
	const level = numberOf(childOf(numbered, "ilvl"), "val");
	return {
		...(align === undefined ? {} : { align }),
		...(outline === undefined || outline < 0 || outline > 8 ? {} : { heading: Math.min(6, outline + 1) }),
		...(list === undefined ? {} : { list }),
		...(level === undefined ? {} : { level }),
	};
}

const ALIGNS: ReadonlyMap<string, Align> = new Map([
	["left", "start"],
	["start", "start"],
	["center", "center"],
	["right", "end"],
	["end", "end"],
	["both", "justify"],
	["distribute", "justify"],
]);

/** What run properties `properties` say themselves. */
function lookIn(properties: Element | undefined): Look {
	const bold = toggle(childOf(properties, "b"));
	const italic = toggle(childOf(properties, "i"));
	const strike = toggle(childOf(properties, "strike") ?? childOf(properties, "dstrike"));
	const hidden = toggle(childOf(properties, "vanish"));
	const underline = toggle(childOf(properties, "u"));
	const color = colorOf(attribute(childOf(properties, "color"), "val"));
	const highlight =
		HIGHLIGHTS.get(attribute(childOf(properties, "highlight"), "val") ?? "") ??
		colorOf(attribute(childOf(properties, "shd"), "fill"));
	const vertical = attribute(childOf(properties, "vertAlign"), "val");
	const size = numberOf(childOf(properties, "sz"), "val");
	return {
		...(bold === undefined ? {} : { bold }),
		...(italic === undefined ? {} : { italic }),
		...(strike === undefined ? {} : { strike }),
		...(hidden === undefined ? {} : { hidden }),
		...(underline === undefined ? {} : { underline }),
		...(color === undefined ? {} : { color }),
		...(highlight === undefined ? {} : { highlight }),
		...(vertical === "superscript" ? { position: "super" as const } : {}),
		...(vertical === "subscript" ? { position: "sub" as const } : {}),
		...(size === undefined ? {} : { size: size / 2 }),
	};
}

/** Six hex digits as a CSS colour; `undefined` for `auto` and anything else. */
export function colorOf(value: string | undefined): string | undefined {
	return value !== undefined && /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : undefined;
}

/** Word's highlighter colours. */
const HIGHLIGHTS: ReadonlyMap<string, string> = new Map([
	["yellow", "#ffff00"],
	["green", "#00ff00"],
	["cyan", "#00ffff"],
	["magenta", "#ff00ff"],
	["blue", "#0000ff"],
	["red", "#ff0000"],
	["darkBlue", "#00008b"],
	["darkCyan", "#008b8b"],
	["darkGreen", "#006400"],
	["darkMagenta", "#8b008b"],
	["darkRed", "#8b0000"],
	["darkYellow", "#808000"],
	["darkGray", "#a9a9a9"],
	["lightGray", "#d3d3d3"],
	["black", "#000000"],
	["white", "#ffffff"],
]);

/** The colours of the document's theme, which its charts use. */
function themeColors(file: PackageFile): ReturnType<typeof colorsOf> {
	const theme = file.xml(file.related(file.main, "theme") ?? "");
	return colorsOf(childOf(theme, "themeElements", "clrScheme"), undefined);
}
