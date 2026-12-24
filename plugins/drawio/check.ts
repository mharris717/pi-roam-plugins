// What the agents' tools say of a diagram: whether draw.io will draw it as meant (`validate`), and what is on it
// (`inspect`). Every finding names its page, cell and line, so an agent fixes the text it wrote without guessing.

import { DiagramError, readDiagram } from "./diagram.ts";
import { cellOf } from "./merge.ts";
import { type XmlElement, XmlError } from "./xml.ts";

/** Something wrong with a diagram: an `error` draw.io refuses or drops cells for, a `warning` it draws otherwise than meant. */
export type Finding = {
	readonly level: "error" | "warning";
	readonly message: string;
	readonly line?: number;
	readonly page?: string;
	readonly cell?: string;
};

/** What `validate` answers. */
export type Verdict = {
	readonly valid: boolean;
	readonly pages: number;
	readonly shapes: number;
	readonly connectors: number;
	readonly findings: readonly Finding[];
	/** How many findings are past those listed. */
	readonly more: number;
};

/** A shape as `inspect` lists it; its place is relative to its parent's when that is a shape. */
export type Shape = {
	readonly id: string;
	readonly label: string;
	readonly parent: string;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly style: string;
};

/** A connector as `inspect` lists it. */
export type Connector = {
	readonly id: string;
	readonly label: string;
	readonly source?: string;
	readonly target?: string;
};

/** A page as `inspect` lists it. */
export type PageOutline = {
	readonly id: string;
	readonly name: string;
	readonly layers: readonly { readonly id: string; readonly name: string }[];
	readonly shapes: readonly Shape[];
	readonly connectors: readonly Connector[];
	/** How many cells are past those listed. */
	readonly more: number;
};

/** The most findings one answer lists. */
export const FINDINGS_MAX = 100;

/** The most cells a page's outline lists. */
export const CELLS_MAX = 500;

/** `text`'s verdict; never throws for what `text` says. */
export async function validate(text: string): Promise<Verdict> {
	const findings: Finding[] = [];
	const counts = { pages: 0, shapes: 0, connectors: 0 };
	try {
		const { root } = await diagramOf(text);
		// In an SVG or a compressed page the lines are those of the diagram's own XML, not of the file.
		const pages = root.children.filter((child) => child.name === "diagram");
		if (pages.length === 0) findings.push(finding("error", "The <mxfile> has no <diagram> page.", root));
		const ids = new Set<string>();
		for (const page of pages) {
			counts.pages++;
			const id = page.attributes.get("id")!;
			if (ids.has(id)) findings.push({ ...finding("error", `Two pages have the id "${id}".`, page), page: id });
			ids.add(id);
			const seen = checkPage(page, (found) => findings.push({ ...found, page: page.attributes.get("name") ?? id }));
			counts.shapes += seen.shapes;
			counts.connectors += seen.connectors;
		}
	} catch (error) {
		if (error instanceof XmlError) findings.push({ level: "error", message: error.message, line: error.line });
		else if (error instanceof DiagramError) findings.push({ level: "error", message: error.message });
		else throw error;
	}
	return {
		valid: findings.every(({ level }) => level !== "error"),
		...counts,
		findings: findings.slice(0, FINDINGS_MAX),
		more: Math.max(0, findings.length - FINDINGS_MAX),
	};
}

/** `text`'s pages; throws an `XmlError` or a `DiagramError` for one that can't be read. */
export async function inspect(text: string): Promise<readonly PageOutline[]> {
	const { root } = await diagramOf(text);
	return root.children.filter((child) => child.name === "diagram").map(outlineOf);
}

async function diagramOf(text: string) {
	// draw.io opens an empty file as a blank page, but an agent that checks one lost what it meant to check.
	if (text.trim() === "") throw new DiagramError("The text is empty: it holds no diagram.");
	const diagram = await readDiagram(text);
	if (diagram === undefined) throw new DiagramError("This SVG holds no diagram: its <svg> has no content attribute.");
	return diagram;
}

function finding(level: Finding["level"], message: string, at: XmlElement, cell?: string): Finding {
	return { level, message, ...(at.line > 0 ? { line: at.line } : {}), ...(cell === undefined ? {} : { cell }) };
}

/** The cells of `page`, each with its id: an `object`'s is on the element around its `mxCell`. */
function cellsOf(page: XmlElement) {
	const model = page.children.find((child) => child.name === "mxGraphModel");
	const root = model?.children.find((child) => child.name === "root");
	return (root?.children ?? []).map((node) => ({ node, cell: cellOf(node), id: node.attributes.get("id") ?? "" }));
}

/** Tells `say` what is wrong with `page`; answers how many shapes and connectors it has. */
function checkPage(page: XmlElement, say: (finding: Finding) => void): { shapes: number; connectors: number } {
	const counts = { shapes: 0, connectors: 0 };
	const models = page.children.filter((child) => child.name === "mxGraphModel");
	if (models.length !== 1 || page.children.length !== 1) {
		say(finding("error", "A <diagram> holds exactly one <mxGraphModel>.", page));
		if (models.length === 0) return counts;
	}
	if (models[0]!.children.filter((child) => child.name === "root").length !== 1) {
		say(finding("error", "An <mxGraphModel> holds exactly one <root>.", models[0]!));
		return counts;
	}
	const cells = cellsOf(page);
	const byId = new Map<string, XmlElement>();
	for (const { node, cell, id } of cells) {
		if (cell === undefined || (node !== cell && node.children.filter(({ name }) => name === "mxCell").length !== 1)) {
			say(finding("error", `<${node.name}> in <root> is neither an <mxCell> nor an <object> around one.`, node, id));
			continue;
		}
		if (id === "") say(finding("error", "A cell has no id.", node));
		else if (byId.has(id)) say(finding("error", `Two cells have the id "${id}".`, node, id));
		else byId.set(id, cell);
	}
	const tops = [...byId].filter(([, cell]) => !cell.attributes.has("parent"));
	if (tops.length === 0) {
		say(finding("error", 'The page has no root cell: start it with <mxCell id="0" />.', page));
		return counts;
	}
	for (const [id, cell] of tops.slice(1))
		say(
			finding(
				"error",
				`Cell "${id}" has no parent: only the root cell has none; a shape's is a layer ("1").`,
				cell,
				id,
			),
		);
	const top = tops[0]![0];
	if (![...byId.values()].some((cell) => cell.attributes.get("parent") === top))
		say(finding("error", `The page has no layer: add <mxCell id="1" parent="${top}" />.`, page));
	for (const [id, cell] of byId) {
		if (id === top) continue;
		const vertex = cell.attributes.get("vertex") === "1";
		const edge = cell.attributes.get("edge") === "1";
		const parent = cell.attributes.get("parent");
		if (parent !== undefined && !byId.has(parent))
			say(finding("error", `Its parent "${parent}" is not on the page.`, cell, id));
		else if (circular(id, byId))
			say(finding("error", "It sits inside itself: its parents go round in a circle.", cell, id));
		if (vertex && edge) say(finding("error", 'It is both vertex="1" and edge="1".', cell, id));
		else if (vertex) {
			counts.shapes++;
			if (parent === top)
				say(finding("error", `Its parent is the root cell "${top}": a shape's is a layer.`, cell, id));
			checkShape(cell, id, say);
		} else if (edge) {
			counts.connectors++;
			if (parent === top)
				say(finding("error", `Its parent is the root cell "${top}": a connector's is a layer.`, cell, id));
			checkConnector(cell, id, byId, say);
		} else if (parent !== top)
			say(finding("warning", 'It is neither vertex="1" nor edge="1", so nothing is drawn.', cell, id));
	}
	return counts;
}

/** Whether cell `id`'s parents lead back to it. */
function circular(id: string, byId: ReadonlyMap<string, XmlElement>): boolean {
	const seen = new Set<string>();
	for (
		let at: string | undefined = id;
		at !== undefined && !seen.has(at);
		at = byId.get(at)?.attributes.get("parent")
	) {
		if (at === id && seen.size > 0) return true;
		seen.add(at);
		if (byId.get(at)?.attributes.get("parent") === id) return true;
	}
	return false;
}

/** The geometry of `cell`: its `mxGeometry` marked `as="geometry"`, without which draw.io drops it. */
function geometryOf(cell: XmlElement): XmlElement | undefined {
	return cell.children.find((child) => child.name === "mxGeometry" && child.attributes.get("as") === "geometry");
}

function checkShape(cell: XmlElement, id: string, say: (finding: Finding) => void): void {
	const geometry = geometryOf(cell);
	if (geometry === undefined) {
		say(finding("error", 'A shape needs an <mxGeometry x y width height as="geometry" />.', cell, id));
		return;
	}
	for (const name of ["x", "y", "width", "height"]) {
		const value = geometry.attributes.get(name);
		if (value !== undefined && (value.trim() === "" || !Number.isFinite(Number(value))))
			say(finding("error", `Its ${name} "${value}" is no number.`, geometry, id));
	}
	const empty = ["width", "height"].filter((name) => !(Number(geometry.attributes.get(name) ?? 0) > 0));
	// A label sitting on a connector has no size of its own.
	if (empty.length > 0 && geometry.attributes.get("relative") !== "1")
		say(finding("warning", `It has no ${empty.join(" and no ")}, so it isn't seen.`, geometry, id));
}

function checkConnector(
	cell: XmlElement,
	id: string,
	byId: ReadonlyMap<string, XmlElement>,
	say: (finding: Finding) => void,
): void {
	const geometry = geometryOf(cell);
	if (geometry === undefined)
		say(finding("error", 'A connector needs an <mxGeometry relative="1" as="geometry" />.', cell, id));
	for (const end of ["source", "target"] as const) {
		const to = cell.attributes.get(end);
		if (to !== undefined && !byId.has(to)) say(finding("error", `Its ${end} "${to}" is not on the page.`, cell, id));
		const point = geometry?.children.some((child) => child.attributes.get("as") === `${end}Point`);
		if (to === undefined && geometry !== undefined && point !== true)
			say(finding("warning", `Its ${end} is joined to nothing: name a cell or give a ${end}Point.`, cell, id));
	}
}

/** A cell's label as plain words: draw.io labels may be HTML. */
function labelOf(node: XmlElement): string {
	const raw = node.attributes.get("value") ?? node.attributes.get("label") ?? "";
	const words = raw
		.replace(/<[^>]*>/g, " ")
		.replace(/&nbsp;/g, " ")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&")
		.replace(/\s+/g, " ")
		.trim();
	return words.length > 200 ? `${words.slice(0, 199)}…` : words;
}

function outlineOf(page: XmlElement): PageOutline {
	const cells = cellsOf(page).filter(({ cell }) => cell !== undefined);
	const top = cells.find(({ cell }) => !cell!.attributes.has("parent"))?.id;
	const layers: { id: string; name: string }[] = [];
	const shapes: Shape[] = [];
	const connectors: Connector[] = [];
	let more = 0;
	for (const { node, cell, id } of cells) {
		if (id === top) continue;
		const at = cell!.attributes;
		const label = labelOf(node);
		const drawn = at.get("vertex") === "1" || at.get("edge") === "1";
		if (!drawn) {
			if (at.get("parent") === top) layers.push({ id, name: label });
		} else if (shapes.length + connectors.length >= CELLS_MAX) more++;
		else if (at.get("edge") === "1") {
			const [source, target] = [at.get("source"), at.get("target")];
			connectors.push({
				id,
				label,
				...(source === undefined ? {} : { source }),
				...(target === undefined ? {} : { target }),
			});
		} else {
			const box = geometryOf(cell!)?.attributes;
			const number = (name: string) => {
				const value = Number(box?.get(name) ?? 0);
				return Number.isFinite(value) ? value : 0;
			};
			shapes.push({
				id,
				label,
				parent: at.get("parent") ?? "",
				x: number("x"),
				y: number("y"),
				width: number("width"),
				height: number("height"),
				style: (at.get("style") ?? "").slice(0, 300),
			});
		}
	}
	return { id: page.attributes.get("id")!, name: page.attributes.get("name") ?? "", layers, shapes, connectors, more };
}
