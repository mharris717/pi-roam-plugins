// XML as the Office parts hold it: a small element tree over the `saxes` parser, elements named by their local name
// (writers choose their own prefixes: `w:p`, `x:row`). `saxes` never expands a document's own entities.

import { SaxesParser } from "saxes";
import { DocumentFailure } from "./failure.ts";

/** An element: its local name, its attributes as written, and its children (texts among them). */
export type Element = {
	readonly name: string;
	readonly attributes: Readonly<Record<string, string>>;
	readonly children: (Element | string)[];
};

/** `name` without its prefix. */
export function localName(name: string): string {
	return name.slice(name.indexOf(":") + 1);
}

/** Parses `text`, calling the handlers with local names as it goes: for a part too large to keep as a tree. */
export function scanXml(
	text: string,
	handlers: {
		/** `end`: where in the text the tag ends. */
		readonly open: (name: string, attributes: Readonly<Record<string, string>>, end: number) => void;
		readonly close: (name: string, end: number) => void;
		readonly text: (text: string) => void;
	},
): void {
	const parser = new SaxesParser();
	parser.on("error", (error) => {
		throw error;
	});
	parser.on("opentag", (tag) =>
		handlers.open(localName(tag.name), tag.attributes as Record<string, string>, parser.position),
	);
	parser.on("closetag", (tag) => handlers.close(localName(tag.name), parser.position));
	parser.on("text", handlers.text);
	parser.on("cdata", handlers.text);
	parser.write(text).close();
}

/** How much a document's parsed parts may hold together: its elements, attributes and texts, and their characters. */
export type XmlBudget = { nodes: number; characters: number };

/** The budget of one document: far past a thousand pages, and well below what fills a worker's memory. */
export function xmlBudget(): XmlBudget {
	return { nodes: 1_500_000, characters: 64 * 1024 * 1024 };
}

/** Parses `text` into its root element, at the expense of `budget`; a document past it is refused as too large. */
export function parseXml(text: string, budget: XmlBudget = xmlBudget()): Element {
	const spend = (nodes: number) => {
		budget.nodes -= nodes;
		if (budget.nodes < 0)
			throw new DocumentFailure("too-large", "the document is too large: it has too many elements");
	};
	budget.characters -= text.length;
	if (budget.characters < 0) throw new DocumentFailure("too-large", "the document is too large: it has too much text");
	const document: Element = { name: "", attributes: {}, children: [] };
	const open: Element[] = [document];
	scanXml(text, {
		open: (name, attributes) => {
			spend(1 + Object.keys(attributes).length);
			const element: Element = { name, attributes, children: [] };
			open.at(-1)?.children.push(element);
			open.push(element);
		},
		close: () => {
			open.pop();
		},
		text: (value) => {
			spend(1);
			open.at(-1)?.children.push(value);
		},
	});
	const root = document.children.find((child) => typeof child !== "string");
	if (root === undefined) throw new Error("an XML part has no element");
	return root as Element;
}

/** `element`'s child elements, only those named `name` when given. */
export function childrenOf(element: Element | undefined, name?: string): Element[] {
	const found: Element[] = [];
	for (const child of element?.children ?? [])
		if (typeof child !== "string" && (name === undefined || child.name === name)) found.push(child);
	return found;
}

/** The element at `path` below `element`, each step the first child of that name. */
export function childOf(element: Element | undefined, ...path: readonly string[]): Element | undefined {
	let at = element;
	for (const name of path)
		at = at?.children.find((child) => typeof child !== "string" && child.name === name) as Element;
	return at;
}

/** Every element named `name` below `element`, in document order. */
export function descendantsOf(element: Element | undefined, name: string): Element[] {
	const found: Element[] = [];
	const visit = (at: Element) => {
		for (const child of at.children) {
			if (typeof child === "string") continue;
			if (child.name === name) found.push(child);
			visit(child);
		}
	};
	if (element !== undefined) visit(element);
	return found;
}

/** `element`'s own attribute `name`, whatever its prefix (`w:val`, `val`); one without a prefix first. */
export function attribute(element: Element | undefined, name: string): string | undefined {
	if (element === undefined) return undefined;
	const plain = element.attributes[name];
	if (plain !== undefined) return plain;
	for (const [key, value] of Object.entries(element.attributes)) if (key.endsWith(`:${name}`)) return value;
	return undefined;
}

/** `element`'s attribute `name` as a number, `undefined` without a finite one. */
export function numberOf(element: Element | undefined, name: string): number | undefined {
	const value = attribute(element, name);
	if (value === undefined || value.trim() === "") return undefined;
	const number = Number(value);
	return Number.isFinite(number) ? number : undefined;
}

/** `element`'s relationship id (`r:id`, `r:embed`, `r:link`): a prefixed attribute, apart from a plain `id`. */
export function relationId(element: Element | undefined, name = "id"): string | undefined {
	for (const [key, value] of Object.entries(element?.attributes ?? {})) if (key.endsWith(`:${name}`)) return value;
	return undefined;
}

/** All text below `element`. */
export function textOf(element: Element | undefined): string {
	let text = "";
	for (const child of element?.children ?? []) text += typeof child === "string" ? child : textOf(child);
	return text;
}

/** An on/off element's value (`<b/>`, `<b val="0"/>`), `undefined` when it isn't there. */
export function toggle(element: Element | undefined): boolean | undefined {
	if (element === undefined) return undefined;
	const value = attribute(element, "val");
	return value !== "0" && value !== "false" && value !== "off" && value !== "none";
}

/** Whether attribute `value` says yes. */
export function isOn(value: string | undefined): boolean {
	return value === "1" || value === "true" || value === "on";
}
