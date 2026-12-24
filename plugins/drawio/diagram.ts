// A diagram file as this plugin reads and writes it: an `mxfile` whose every page is plain XML. A file holds one as
// itself (`.drawio`, `.dio`), as a bare `mxGraphModel`, or inside an SVG's `content` attribute (`.drawio.svg`,
// `.dio.svg`); draw.io's older files deflate each page, which is undone here, so agents and people read the same text.

import { DIAGRAM_MAX } from "./own.ts";
import { element, parseXml, writeXml, type XmlElement } from "./xml.ts";

/** A file's diagram: its `mxfile`, pages plain and each with an id, and how the file holds it. */
export type DiagramFile = { readonly kind: "xml" | "svg"; readonly root: XmlElement };

/** A file that holds no diagram this plugin reads: why, in words for an agent or a person. */
export class DiagramError extends Error {
	override readonly name = "DiagramError";
}

/** The model of a page nobody has drawn on: draw.io's root cell and its default layer. */
function blankModel(): XmlElement {
	const cells = [
		element("mxCell", [["id", "0"]]),
		element("mxCell", [
			["id", "1"],
			["parent", "0"],
		]),
	];
	return element("mxGraphModel", [], [element("root", [], cells)]);
}

/** How an SVG starts that holds a diagram and no picture yet. */
const BLANK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" content=""></svg>\n';

/** The diagram `text` holds; `undefined` for an SVG that holds none. An empty file is a blank diagram of kind `blank`. */
export async function readDiagram(text: string, blank: DiagramFile["kind"] = "xml"): Promise<DiagramFile | undefined> {
	if (text.length > DIAGRAM_MAX) throw new DiagramError("The diagram is larger than 16 MiB.");
	if (text.trim() === "") return { kind: blank, root: await plainFile(blankModel()) };
	const top = parseXml(text, { rootOnly: true });
	if (top.name !== "svg") return { kind: "xml", root: await plainFile(parseXml(text)) };
	const content = top.attributes.get("content")?.trim() ?? "";
	if (content === "") return undefined;
	const inner = content.startsWith("<")
		? content
		: content.startsWith("%")
			? unescaped(content)
			: await inflated(content);
	return { kind: "svg", root: await plainFile(parseXml(inner)) };
}

/** `root` (an `mxfile` or a bare model) as an `mxfile` whose pages are plain and named by an id. */
async function plainFile(root: XmlElement): Promise<XmlElement> {
	if (root.name === "mxGraphModel")
		return element(
			"mxfile",
			[],
			[
				element(
					"diagram",
					[
						["id", "page-1"],
						["name", "Page-1"],
					],
					[root],
				),
			],
		);
	if (root.name !== "mxfile")
		throw new DiagramError(`The document element is <${root.name}>; a diagram's is <mxfile> or <mxGraphModel>.`);
	const taken = new Set(root.children.map((page) => page.attributes.get("id")));
	const children = await Promise.all(
		root.children.map(async (page, index) => {
			if (page.name !== "diagram") return page;
			const attributes = new Map(page.attributes);
			if ((attributes.get("id") ?? "") === "") {
				// By its place, so every read of the same file names the page alike.
				let id = `page-${index + 1}`;
				while (taken.has(id)) id += "-";
				attributes.set("id", id);
			}
			const packed = page.children.length === 0 && page.text !== "";
			const models = packed ? [parseXml(await inflated(page.text))] : page.children;
			return { ...page, attributes, children: models.length === 0 ? [blankModel()] : models, text: "" };
		}),
	);
	const attributes = new Map(root.attributes);
	attributes.delete("compressed");
	return { ...root, attributes, children };
}

/** `text` with its `%` escapes undone. */
function unescaped(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		throw new DiagramError("The diagram's compressed data is damaged.");
	}
}

/** A compressed page as draw.io writes one (base64 of raw deflate of percent-escaped XML), or its escaped XML alone. */
async function inflated(packed: string): Promise<string> {
	const compact = packed.replace(/\s+/g, "");
	if (compact.startsWith("%3C") || compact.startsWith("%3c")) return unescaped(compact);
	const parts: string[] = [];
	try {
		const bytes = Uint8Array.from(atob(compact), (char) => char.charCodeAt(0));
		const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
		const decoder = new TextDecoder();
		let size = 0;
		for (const reader = stream.getReader(); ; ) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > DIAGRAM_MAX * 3) {
				await reader.cancel();
				break;
			}
			parts.push(decoder.decode(value, { stream: true }));
		}
		if (size > DIAGRAM_MAX * 3) parts.length = 0;
	} catch {
		throw new DiagramError("The diagram's compressed data is damaged.");
	}
	if (parts.length === 0) throw new DiagramError("The diagram is empty or larger than 16 MiB once uncompressed.");
	return unescaped(parts.join(""));
}

/** `root` as a file's text. */
export function writeDiagram(root: XmlElement): string {
	return `${writeXml(root)}\n`;
}

/** SVG `text` holding `root` in place of its diagram, its picture as it was: none for an empty `text`. */
export function withDiagram(text: string, root: XmlElement): string {
	const content = writeDiagram(root).replace(/[&<>"\n]/g, (found) => `&#${found.charCodeAt(0)};`);
	return (text.trim() === "" ? BLANK_SVG : text).replace(
		/(\scontent\s*=\s*)("[^"]*"|'[^']*')/,
		(_whole, name: string) => `${name}"${content}"`,
	);
}

/** What draw.io notes in a file that is no change of the diagram: the program that saved it, and where it is scrolled. */
const NOTES: Readonly<Record<string, ReadonlySet<string>>> = {
	mxfile: new Set(["host", "modified", "agent", "etag", "version", "type", "pages", "compressed"]),
	mxGraphModel: new Set(["dx", "dy"]),
};

/** Whether attribute `name` of an element named `element` says nothing of the diagram. */
export function isNote(element: string, name: string): boolean {
	return NOTES[element]?.has(name) === true;
}

/** The elements whose attributes are measures: `1.0` and `1` are one there, and two texts anywhere else. */
const MEASURED: ReadonlySet<string> = new Set(["mxGeometry", "mxPoint", "mxRectangle", "mxGraphModel"]);

const forms = new WeakMap<XmlElement, string>();

/**
 * `node` in one spelling, equal for two that draw the same: attributes sorted, empty ones and a geometry's zeros left
 * out, measures as numbers, and what isn't the diagram's (the saving program, the scroll position) dropped.
 */
export function canonical(node: XmlElement): string {
	const known = forms.get(node);
	if (known !== undefined) return known;
	const attributes = [...node.attributes]
		.filter(
			([name, value]) =>
				value !== "" &&
				!isNote(node.name, name) &&
				!((node.name === "mxGeometry" || node.name === "mxPoint") && Number(value) === 0),
		)
		.map(([name, value]) => [
			name,
			MEASURED.has(node.name) && /^-?\d+(?:\.\d+)?$/.test(value) ? String(Number(value)) : value,
		])
		.sort(([a], [b]) => (a! < b! ? -1 : 1));
	const form = JSON.stringify([node.name, attributes, node.text, node.children.map(canonical)]);
	forms.set(node, form);
	return form;
}

/** Whether `a` and `b` draw the same. */
export function same(a: XmlElement, b: XmlElement): boolean {
	return a === b || canonical(a) === canonical(b);
}
