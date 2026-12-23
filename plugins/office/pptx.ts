// PowerPoint decks: each slide as its shapes where they stand, in the look they inherit (a shape's own, then its
// layout's, then its master's, with the theme's colours), with its speaker notes. Positions are in points.

import { chartTable } from "./chart.ts";
import { joined, linkOf } from "./docx.ts";
import type { Align, Cell, Paragraph, Run, Table } from "./model.ts";
import { written } from "./numbering.ts";
import { type PackageFile, type Picture, pictureOf, type Relation } from "./package-file.ts";
import {
	attribute,
	childOf,
	childrenOf,
	descendantsOf,
	type Element,
	isOn,
	numberOf,
	relationId,
	textOf,
} from "./xml.ts";

const EMU_PER_POINT = 12_700;

/** A place on a slide, in points; `turn` in degrees clockwise. */
export type Box = {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly turn?: number;
};

/** What fills a shape or a slide: a CSS colour, the stops of a gradient (degrees clockwise from the top), a picture. */
export type Fill =
	| { readonly kind: "color"; readonly color: string }
	| {
			readonly kind: "gradient";
			readonly angle: number;
			readonly stops: readonly { readonly at: number; readonly color: string }[];
	  }
	| { readonly kind: "picture"; readonly picture: Picture };

export type Outline = { readonly color: string; readonly width: number };

/** What a shape is on its slide. */
export type ShapeContent =
	| {
			readonly kind: "text";
			readonly paragraphs: readonly Paragraph[];
			readonly anchor: "start" | "center" | "end";
			/** Its text runs on without wrapping. */
			readonly nowrap?: boolean;
	  }
	| { readonly kind: "picture"; readonly picture: Picture; readonly alt?: string }
	| { readonly kind: "table"; readonly table: Table }
	| { readonly kind: "line"; readonly rising: boolean };

export type Shape = {
	readonly box: Box;
	readonly content: ShapeContent;
	readonly title?: boolean;
	readonly round?: "corners" | "full";
	readonly fill?: Fill;
	readonly outline?: Outline;
};

export type Slide = {
	readonly number: number;
	readonly title?: string;
	readonly hidden: boolean;
	readonly background?: Fill;
	/** What its layout and master draw behind it. */
	readonly behind: readonly Shape[];
	readonly shapes: readonly Shape[];
	readonly notes?: string;
};

export type Deck = {
	/** The slides' size in points. */
	readonly width: number;
	readonly height: number;
	readonly count: number;
	/** Slide `number`, from 1. */
	readonly slide: (number: number) => Slide;
};

/** Opens the deck `file`. */
export function openDeck(file: PackageFile): Deck {
	const root = file.xml(file.main);
	const relations = file.relations(file.main);
	const size = childOf(root, "sldSz");
	const parts = childrenOf(childOf(root, "sldIdLst"), "sldId").flatMap((element) => {
		const relation = relations.get(relationId(element) ?? "");
		return relation === undefined || relation.external || !file.has(relation.target) ? [] : [relation.target];
	});
	const defaults = childOf(root, "defaultTextStyle");
	return {
		width: (numberOf(size, "cx") ?? 9_144_000) / EMU_PER_POINT,
		height: (numberOf(size, "cy") ?? 6_858_000) / EMU_PER_POINT,
		count: parts.length,
		slide: (number) => {
			const part = parts[number - 1];
			if (part === undefined) throw new Error(`no slide ${number}`);
			return readSlide(file, part, number, defaults);
		},
	};
}

/** A slide, its layout or its master: its part, and what its shapes need of it. */
type Sheet = {
	readonly root: Element | undefined;
	readonly relations: ReadonlyMap<string, Relation>;
};

/** What every shape of a slide is read with. */
type Look = {
	readonly file: PackageFile;
	readonly layout: Sheet;
	readonly master: Sheet;
	readonly color: (container: Element | undefined) => string | undefined;
	readonly defaults: Element | undefined;
	readonly number: number;
	/** The widths of the theme's lines, thin to thick, in EMU. */
	readonly lineWidths: readonly (number | undefined)[];
};

function readSlide(file: PackageFile, part: string, number: number, defaults: Element | undefined): Slide {
	const sheetOf = (at: string | undefined): Sheet =>
		at === undefined
			? { root: undefined, relations: new Map() }
			: { root: file.xml(at), relations: file.relations(at) };
	const layoutPart = file.related(part, "slideLayout");
	const masterPart = layoutPart === undefined ? undefined : file.related(layoutPart, "slideMaster");
	const [slide, layout, master] = [sheetOf(part), sheetOf(layoutPart), sheetOf(masterPart)];
	const theme = file.xml((masterPart === undefined ? undefined : file.related(masterPart, "theme")) ?? "");
	const override = [slide, layout].map(({ root }) => childOf(root, "clrMapOvr", "overrideClrMapping")).find(Boolean);
	const look: Look = {
		file,
		layout,
		master,
		color: colorsOf(childOf(theme, "themeElements", "clrScheme"), override ?? childOf(master.root, "clrMap")),
		defaults,
		number,
		lineWidths: childrenOf(childOf(theme, "themeElements", "fmtScheme", "lnStyleLst"), "ln").map((line) =>
			numberOf(line, "w"),
		),
	};
	const tree = (sheet: Sheet) => childOf(sheet.root, "cSld", "spTree");
	const shows = ({ root }: Sheet) => attribute(root, "showMasterSp") !== "0";
	const behind = [
		...(shows(slide) && shows(layout) ? shapesIn(tree(master), master, look, WHOLE, true) : []),
		...(shows(slide) ? shapesIn(tree(layout), layout, look, WHOLE, true) : []),
	];
	const shapes = shapesIn(tree(slide), slide, look, WHOLE, false);
	const background = [slide, layout, master]
		.map((sheet) => backgroundOf(sheet, look))
		.find((fill) => fill !== undefined);
	const title = shapes
		.flatMap((shape) => (shape.title && shape.content.kind === "text" ? shape.content.paragraphs : []))
		.map(({ runs }) => runs.map((run) => run.text).join(""))
		.join(" ")
		.replace(/\s+/g, " ")
		.trim();
	const notes = notesOf(file, part);
	return {
		number,
		hidden: attribute(slide.root, "show") === "0",
		behind,
		shapes,
		...(title === "" ? {} : { title }),
		...(background === undefined ? {} : { background }),
		...(notes === "" ? {} : { notes }),
	};
}

/** The speaker notes of slide `part`, a line per paragraph. */
function notesOf(file: PackageFile, part: string): string {
	const root = file.xml(file.related(part, "notesSlide") ?? "");
	return descendantsOf(root, "sp")
		.filter((shape) => attribute(placeholderOf(shape), "type") === "body")
		.flatMap((shape) => childrenOf(childOf(shape, "txBody"), "p"))
		.map((paragraph) => descendantsOf(paragraph, "t").map(textOf).join(""))
		.join("\n")
		.trim();
}

function backgroundOf({ root, relations }: Sheet, { color }: Look): Fill | undefined {
	const background = childOf(root, "cSld", "bg");
	const properties = childOf(background, "bgPr");
	if (properties !== undefined) return fillOf(properties, relations, color);
	const plain = color(childOf(background, "bgRef"));
	return plain === undefined ? undefined : { kind: "color", color: plain };
}

/** How a group's own coordinates lie on the slide, in EMU. */
type Frame = { readonly x: number; readonly y: number; readonly scaleX: number; readonly scaleY: number };

const WHOLE: Frame = { x: 0, y: 0, scaleX: 1, scaleY: 1 };

/** The shapes of `tree`, groups opened, in drawing order; `fixed`: a layout's or a master's, without placeholders. */
function shapesIn(tree: Element | undefined, sheet: Sheet, look: Look, frame: Frame, fixed: boolean): Shape[] {
	return childrenOf(tree).flatMap((element): Shape[] => {
		if (isOn(attribute(childrenOf(childrenOf(element)[0], "cNvPr")[0], "hidden"))) return [];
		switch (element.name) {
			case "AlternateContent":
				return shapesIn(childOf(element, "Choice") ?? childOf(element, "Fallback"), sheet, look, frame, fixed);
			case "grpSp":
				return shapesIn(element, sheet, look, groupFrame(childOf(element, "grpSpPr", "xfrm"), frame), fixed);
			case "sp":
			case "cxnSp":
				return fixed && placeholderOf(element) !== undefined ? [] : textShape(element, sheet, look, frame);
			case "pic":
				return pictureShape(element, sheet, look, frame);
			case "graphicFrame":
				return frameShapes(element, sheet, look, frame);
			default:
				return [];
		}
	});
}

/** The frame of a group placed by `transform` in `outer`. */
function groupFrame(transform: Element | undefined, outer: Frame): Frame {
	const read = (name: string, key: string) => numberOf(childOf(transform, name), key);
	const [x, y] = [read("off", "x") ?? 0, read("off", "y") ?? 0];
	const [width, height] = [read("ext", "cx") ?? 0, read("ext", "cy") ?? 0];
	const scaleX = outer.scaleX * (width / (read("chExt", "cx") || width || 1) || 1);
	const scaleY = outer.scaleY * (height / (read("chExt", "cy") || height || 1) || 1);
	return {
		x: outer.x + x * outer.scaleX - (read("chOff", "x") ?? 0) * scaleX,
		y: outer.y + y * outer.scaleY - (read("chOff", "y") ?? 0) * scaleY,
		scaleX,
		scaleY,
	};
}

/** Where `transform` puts a shape in `frame`. */
function boxOf(transform: Element | undefined, frame: Frame): Box | undefined {
	const read = (name: string, key: string) => numberOf(childOf(transform, name), key);
	const [x, y, width, height] = [read("off", "x"), read("off", "y"), read("ext", "cx"), read("ext", "cy")];
	if (x === undefined || y === undefined || width === undefined || height === undefined) return undefined;
	const turn = numberOf(transform, "rot");
	return {
		x: (frame.x + x * frame.scaleX) / EMU_PER_POINT,
		y: (frame.y + y * frame.scaleY) / EMU_PER_POINT,
		width: (width * frame.scaleX) / EMU_PER_POINT,
		height: (height * frame.scaleY) / EMU_PER_POINT,
		...(turn ? { turn: turn / 60_000 } : {}),
	};
}

/** Nowhere: a shape whose place nothing says still has its text. */
const NOWHERE: Box = { x: 0, y: 0, width: 0, height: 0 };

function placeholderOf(shape: Element | undefined): Element | undefined {
	return descendantsOf(childrenOf(shape)[0], "ph")[0];
}

/** The placeholder of `sheet` that `placeholder` stands for: by its index on a layout, else by its type. */
function inherited(sheet: Sheet, placeholder: Element | undefined, byIndex: boolean): Element | undefined {
	if (placeholder === undefined) return undefined;
	const type = attribute(placeholder, "type") ?? "body";
	const index = attribute(placeholder, "idx");
	const candidates = descendantsOf(childOf(sheet.root, "cSld", "spTree"), "sp").flatMap((shape) => {
		const own = placeholderOf(shape);
		return own === undefined ? [] : [{ shape, type: attribute(own, "type") ?? "body", index: attribute(own, "idx") }];
	});
	const same = (a: string, b: string) => a === b || (TITLES.has(a) && TITLES.has(b));
	return (
		(byIndex && index !== undefined ? candidates.find((one) => one.index === index) : undefined) ??
		candidates.find((one) => same(one.type, type)) ??
		(type === "subTitle" || type === "obj" ? candidates.find((one) => one.type === "body") : undefined)
	)?.shape;
}

const TITLES: ReadonlySet<string> = new Set(["title", "ctrTitle"]);

function textShape(element: Element, sheet: Sheet, look: Look, frame: Frame): Shape[] {
	const placeholder = placeholderOf(element);
	const type = placeholder === undefined ? undefined : (attribute(placeholder, "type") ?? "body");
	const onLayout = inherited(look.layout, placeholder, true);
	const onMaster = inherited(look.master, onLayout === undefined ? placeholder : placeholderOf(onLayout), false);
	const sources = [element, onLayout, onMaster];
	const properties = sources.map((source) => childOf(source, "spPr"));
	const box =
		boxOf(childOf(properties[0], "xfrm"), frame) ??
		boxOf(childOf(properties[1], "xfrm"), WHOLE) ??
		boxOf(childOf(properties[2], "xfrm"), WHOLE) ??
		NOWHERE;
	const style = childOf(element, "style");
	const outline = outlineOf(childOf(properties[0], "ln"), childOf(style, "lnRef"), look);
	const geometry = attribute(childOf(properties[0], "prstGeom"), "prst");
	if (element.name === "cxnSp" || geometry === "line") {
		const transform = childOf(properties[0], "xfrm");
		const rising = isOn(attribute(transform, "flipV")) !== isOn(attribute(transform, "flipH"));
		return outline === undefined ? [] : [{ box, content: { kind: "line", rising }, outline }];
	}

	let fill: Fill | undefined;
	for (const [at, own] of properties.entries()) {
		if (childOf(own, "noFill") !== undefined) break;
		fill = fillOf(
			own,
			at === 0 ? sheet.relations : at === 1 ? look.layout.relations : look.master.relations,
			look.color,
		);
		if (fill !== undefined) break;
		if (at === 0) {
			const plain = referred(childOf(style, "fillRef"), look);
			if (plain !== undefined) fill = { kind: "color", color: plain };
			if (fill !== undefined) break;
		}
	}
	const bodies = sources.map((source) => childOf(source, "txBody"));
	const anchor = bodies
		.map((body) => attribute(childOf(body, "bodyPr"), "anchor"))
		.find((value) => value !== undefined);
	const master = childOf(
		look.master.root,
		"txStyles",
		type === undefined
			? "otherStyle"
			: TITLES.has(type)
				? "titleStyle"
				: BODIES.has(type)
					? "bodyStyle"
					: "otherStyle",
	);
	const paragraphs = paragraphsIn(bodies[0], sheet, look, {
		lists: [...bodies.map((body) => childOf(body, "lstStyle")), master, look.defaults],
		color: look.color(childOf(style, "fontRef")),
	});
	const drawn = fill !== undefined || outline !== undefined;
	if (!drawn && paragraphs.every(({ runs }) => runs.length === 0)) return [];
	return [
		{
			box,
			content: {
				kind: "text",
				paragraphs,
				anchor: anchor === "ctr" ? "center" : anchor === "b" ? "end" : "start",
				...(attribute(childOf(bodies[0], "bodyPr"), "wrap") === "none" ? { nowrap: true } : {}),
			},
			...(type !== undefined && TITLES.has(type) ? { title: true } : {}),
			...(geometry === "ellipse" ? { round: "full" } : geometry === "roundRect" ? { round: "corners" } : {}),
			...(fill === undefined ? {} : { fill }),
			...(outline === undefined ? {} : { outline }),
		},
	];
}

/** The placeholder types whose text looks as the master's body. */
const BODIES: ReadonlySet<string> = new Set(["body", "subTitle", "obj"]);

function pictureShape(element: Element, sheet: Sheet, look: Look, frame: Frame): Shape[] {
	const picture = pictureOf(sheet.relations, relationId(childOf(element, "blipFill", "blip"), "embed"));
	if (picture === undefined) return [];
	const onLayout = inherited(look.layout, placeholderOf(element), true);
	const box =
		boxOf(childOf(element, "spPr", "xfrm"), frame) ?? boxOf(childOf(onLayout, "spPr", "xfrm"), WHOLE) ?? NOWHERE;
	const alt = attribute(childOf(element, "nvPicPr", "cNvPr"), "descr");
	const outline = outlineOf(childOf(element, "spPr", "ln"), undefined, look);
	return [
		{
			box,
			content: { kind: "picture", picture, ...(alt ? { alt } : {}) },
			...(outline === undefined ? {} : { outline }),
		},
	];
}

/** A table, a chart's data, or a diagram's texts. */
function frameShapes(element: Element, sheet: Sheet, look: Look, frame: Frame): Shape[] {
	const box = boxOf(childOf(element, "xfrm"), frame) ?? NOWHERE;
	const data = childOf(element, "graphic", "graphicData");
	const table = childOf(data, "tbl");
	if (table !== undefined) return [{ box, content: { kind: "table", table: tableOf(table, sheet, look) } }];
	const chart = sheet.relations.get(relationId(childOf(data, "chart")) ?? "");
	if (chart !== undefined) {
		const values = chartTable(look.file, chart.target, look.color);
		return values === undefined ? [] : [{ box, content: { kind: "table", table: values } }];
	}
	const diagram = sheet.relations.get(relationId(childOf(data, "relIds"), "dm") ?? "");
	if (diagram === undefined) return [];
	const paragraphs = descendantsOf(look.file.xml(diagram.target), "p").flatMap((paragraph): Paragraph[] => {
		const text = descendantsOf(paragraph, "t").map(textOf).join("");
		return text.trim() === ""
			? []
			: [{ kind: "paragraph", runs: [{ text, size: 14 }], list: { level: 0, marker: "•" } }];
	});
	return paragraphs.length === 0 ? [] : [{ box, content: { kind: "text", paragraphs, anchor: "center" } }];
}

function tableOf(table: Element, sheet: Sheet, look: Look): Table {
	const text = { lists: [look.defaults], color: undefined };
	const rows = childrenOf(table, "tr").map((row) =>
		childrenOf(row, "tc").flatMap((cell): Cell[] => {
			// Covered by a cell spanning over it.
			if (isOn(attribute(cell, "hMerge")) || isOn(attribute(cell, "vMerge"))) return [];
			const [columns, spanned] = [numberOf(cell, "gridSpan") ?? 1, numberOf(cell, "rowSpan") ?? 1];
			const fill = look.color(childOf(cell, "tcPr", "solidFill"));
			return [
				{
					blocks: paragraphsIn(childOf(cell, "txBody"), sheet, look, text),
					...(columns > 1 ? { columns } : {}),
					...(spanned > 1 ? { rows: spanned } : {}),
					...(fill === undefined ? {} : { fill }),
				},
			];
		}),
	);
	return { kind: "table", rows };
}

/** Where a text's look comes from: its list styles, the nearest first, and its shape's colour. */
type TextLook = { readonly lists: readonly (Element | undefined)[]; readonly color: string | undefined };

function paragraphsIn(body: Element | undefined, sheet: Sheet, look: Look, { lists, color }: TextLook): Paragraph[] {
	const scale = (numberOf(childOf(body, "bodyPr", "normAutofit"), "fontScale") ?? 100_000) / 100_000;
	/** The automatic numbers so far, by level. */
	const counts: number[] = [];
	const paragraphs = childrenOf(body, "p").map((element): Paragraph => {
		const own = childOf(element, "pPr");
		const level = Math.min(8, Math.max(0, numberOf(own, "lvl") ?? 0));
		const styles = [own, ...lists.map((list) => childOf(list, `lvl${level + 1}pPr`))];
		const first = <T>(read: (style: Element | undefined) => T | undefined): T | undefined => {
			for (const style of styles) {
				const found = read(style);
				if (found !== undefined) return found;
			}
			return undefined;
		};
		const base = {
			bold: first((style) => onOff(childOf(style, "defRPr"), "b")),
			italic: first((style) => onOff(childOf(style, "defRPr"), "i")),
			size: first((style) => numberOf(childOf(style, "defRPr"), "sz")) ?? 1800,
			color: color ?? first((style) => look.color(childOf(style, "defRPr", "solidFill"))),
		};
		const runs = childrenOf(element).flatMap((child): Run[] => {
			if (child.name !== "r" && child.name !== "br" && child.name !== "fld") return [];
			const properties = childOf(child, "rPr");
			const text =
				child.name === "br"
					? "\n"
					: child.name === "fld" && attribute(child, "type") === "slidenum"
						? String(look.number)
						: textOf(childOf(child, "t"));
			if (text === "") return [];
			const underline = attribute(properties, "u");
			const strike = attribute(properties, "strike");
			const raised = numberOf(properties, "baseline") ?? 0;
			const link = linkOf(sheet.relations, relationId(childOf(properties, "hlinkClick")));
			const shown = look.color(childOf(properties, "solidFill")) ?? base.color;
			return [
				{
					text,
					size: Math.round(((numberOf(properties, "sz") ?? base.size) * scale) / 10) / 10,
					...((onOff(properties, "b") ?? base.bold) ? { bold: true } : {}),
					...((onOff(properties, "i") ?? base.italic) ? { italic: true } : {}),
					...(underline !== undefined && underline !== "none" ? { underline: true } : {}),
					...(strike !== undefined && strike !== "noStrike" ? { strike: true } : {}),
					...(raised > 0 ? { position: "super" as const } : raised < 0 ? { position: "sub" as const } : {}),
					...(shown === undefined ? {} : { color: shown }),
					...(link === undefined ? {} : { link }),
				},
			];
		});
		const align = first((style) => ALIGNS.get(attribute(style, "algn") ?? ""));
		const bullet = first((style) => childrenOf(style).find(({ name }) => BULLETS.has(name)));
		let marker: string | undefined;
		if (runs.length > 0 && bullet?.name === "buChar") marker = bulletOf(attribute(bullet, "char"));
		if (runs.length > 0 && bullet?.name === "buAutoNum") {
			counts[level] = (counts[level] ?? (numberOf(bullet, "startAt") ?? 1) - 1) + 1;
			counts.length = level + 1;
			marker = numbered(counts[level], attribute(bullet, "type") ?? "arabicPeriod");
		} else if (runs.length > 0) counts.length = Math.min(counts.length, level);
		return {
			kind: "paragraph",
			runs: joined(runs),
			...(align === undefined ? {} : { align }),
			...(marker === undefined ? {} : { list: { level, marker } }),
		};
	});
	while (paragraphs.length > 0 && paragraphs.at(-1)?.runs.length === 0) paragraphs.pop();
	return paragraphs;
}

const BULLETS: ReadonlySet<string> = new Set(["buNone", "buChar", "buAutoNum", "buBlip"]);

const ALIGNS: ReadonlyMap<string, Align> = new Map([
	["l", "start"],
	["ctr", "center"],
	["r", "end"],
	["just", "justify"],
	["dist", "justify"],
]);

/** A bullet's character: its own, or a dot for one only its symbol font draws. */
function bulletOf(char: string | undefined): string {
	return char === undefined || /^[\uE000-\uF8FF\w§]/.test(char) ? "•" : char;
}

/** Number `count` in PowerPoint's numbering `type` ("romanLcParenR"). */
function numbered(count: number, type: string): string {
	const [, kind = "arabic", ending = "Period"] = /^(alphaLc|alphaUc|romanLc|romanUc|arabic)(\w*)$/.exec(type) ?? [];
	const text = written(count, NUMBERS.get(kind) ?? "decimal");
	return ending === "ParenBoth"
		? `(${text})`
		: ending === "ParenR"
			? `${text})`
			: ending === "Plain"
				? text
				: `${text}.`;
}

const NUMBERS: ReadonlyMap<string, string> = new Map([
	["alphaLc", "lowerLetter"],
	["alphaUc", "upperLetter"],
	["romanLc", "lowerRoman"],
	["romanUc", "upperRoman"],
]);

/** Attribute `name` as on or off, `undefined` when it isn't there. */
function onOff(element: Element | undefined, name: string): boolean | undefined {
	const value = attribute(element, name);
	return value === undefined ? undefined : isOn(value);
}

/** The colour a shape's style refers to, unless it refers to none (index 0). */
function referred(reference: Element | undefined, look: Look): string | undefined {
	return reference === undefined || attribute(reference, "idx") === "0" ? undefined : look.color(reference);
}

function outlineOf(line: Element | undefined, reference: Element | undefined, look: Look): Outline | undefined {
	if (childOf(line, "noFill") !== undefined) return undefined;
	const color = look.color(childOf(line, "solidFill")) ?? referred(reference, look);
	if (color === undefined) return undefined;
	const width = numberOf(line, "w") ?? look.lineWidths[(numberOf(reference, "idx") ?? 1) - 1] ?? 9_525;
	return { color, width: width / EMU_PER_POINT };
}

function fillOf(
	properties: Element | undefined,
	relations: ReadonlyMap<string, Relation>,
	color: Look["color"],
): Fill | undefined {
	const plain = color(childOf(properties, "solidFill"));
	if (plain !== undefined) return { kind: "color", color: plain };
	const picture = pictureOf(relations, relationId(childOf(properties, "blipFill", "blip"), "embed"));
	if (picture !== undefined) return { kind: "picture", picture };
	// A pattern's ground, which its text is made to be read on; without its lines.
	const pattern = childOf(properties, "pattFill");
	if (pattern !== undefined) return { kind: "color", color: color(childOf(pattern, "bgClr")) ?? "#ffffff" };
	const gradient = childOf(properties, "gradFill");
	const stops = childrenOf(childOf(gradient, "gsLst"), "gs").flatMap((stop) => {
		const at = color(stop);
		return at === undefined ? [] : [{ at: (numberOf(stop, "pos") ?? 0) / 1000, color: at }];
	});
	if (stops.length === 0) return undefined;
	// DrawingML counts from the left edge, CSS from the top.
	const angle = (numberOf(childOf(gradient, "lin"), "ang") ?? 0) / 60_000 + 90;
	return { kind: "gradient", angle, stops: stops.sort((a, b) => a.at - b.at) };
}

/** Reads the colour a container holds as CSS, through the theme's scheme `scheme` and the master's `map`. */
export function colorsOf(scheme: Element | undefined, map: Element | undefined): Look["color"] {
	return (container) => {
		for (const element of childrenOf(container)) {
			const base = baseColor(element, scheme, map);
			if (base !== undefined) return adjusted(base, element);
		}
		return undefined;
	};
}

type Rgb = readonly [number, number, number];

function baseColor(element: Element, scheme: Element | undefined, map: Element | undefined): Rgb | undefined {
	switch (element.name) {
		case "srgbClr":
			return rgbOf(attribute(element, "val"));
		case "sysClr":
			return rgbOf(attribute(element, "lastClr"));
		case "prstClr":
			return rgbOf(PRESETS.get(attribute(element, "val") ?? ""));
		case "schemeClr": {
			const name = attribute(element, "val") ?? "";
			const known = childrenOf(childOf(scheme, attribute(map, name) ?? name))[0];
			return known === undefined || known.name === "schemeClr" ? undefined : baseColor(known, scheme, map);
		}
		default:
			return undefined;
	}
}

/** The preset colours decks use. */
const PRESETS: ReadonlyMap<string, string> = new Map([
	["black", "000000"],
	["white", "FFFFFF"],
	["red", "FF0000"],
	["green", "008000"],
	["blue", "0000FF"],
	["yellow", "FFFF00"],
	["orange", "FFA500"],
	["gray", "808080"],
	["grey", "808080"],
]);

function rgbOf(value: string | undefined): Rgb | undefined {
	if (value === undefined || !/^[0-9a-f]{6}$/i.test(value)) return undefined;
	const number = Number.parseInt(value, 16);
	return [number >> 16, (number >> 8) & 255, number & 255];
}

/** An sRGB channel as light from 0 to 1, which shades and tints mix, and back. */
function linear(channel: number): number {
	const value = channel / 255;
	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function encoded(light: number): number {
	return 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);
}

/** `rgb` with the changes `element` asks for: lightness, shade, tint and transparency. */
function adjusted(rgb: Rgb, element: Element): string {
	let [red, green, blue] = rgb;
	let alpha = 1;
	const each = (change: (channel: number) => number) => {
		[red, green, blue] = [change(red), change(green), change(blue)];
	};
	for (const change of childrenOf(element)) {
		const part = (numberOf(change, "val") ?? 100_000) / 100_000;
		if (change.name === "alpha") alpha = part;
		else if (change.name === "shade") each((channel) => encoded(linear(channel) * part));
		else if (change.name === "tint") each((channel) => encoded(1 - (1 - linear(channel)) * part));
		else if (change.name === "lumMod" || change.name === "lumOff") {
			const lightness = (Math.max(red, green, blue) + Math.min(red, green, blue)) / 510;
			const wanted = Math.min(1, Math.max(0, change.name === "lumMod" ? lightness * part : lightness + part));
			// Towards white or black keeps the hue.
			if (wanted <= lightness) each((channel) => channel * (lightness === 0 ? 1 : wanted / lightness));
			else each((channel) => 255 - (255 - channel) * (lightness === 1 ? 1 : (1 - wanted) / (1 - lightness)));
		}
	}
	const channel = (value: number) => Math.round(Math.min(255, Math.max(0, value)));
	const digits = [red, green, blue].map((value) => channel(value).toString(16).padStart(2, "0")).join("");
	return `#${digits}${
		alpha < 1
			? channel(alpha * 255)
					.toString(16)
					.padStart(2, "0")
			: ""
	}`;
}
