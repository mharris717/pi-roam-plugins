// The XML a diagram is written in: a small strict parser that says where a document breaks (line and column, what an
// agent needs to fix it) and a writer that puts one element per line, so files diff and exact-text edits stay small.
// The same code runs in the page, on the worker and in tests. No external entity or DTD is ever read.

/** An element: its attributes in order, its child elements, its own text (none for whitespace alone) and its line. */
export type XmlElement = {
	readonly name: string;
	readonly attributes: ReadonlyMap<string, string>;
	readonly children: readonly XmlElement[];
	readonly text: string;
	readonly line: number;
};

/** A document that is not well-formed: why, and where. */
export class XmlError extends Error {
	readonly line: number;
	readonly column: number;
	constructor(reason: string, line: number, column: number) {
		super(`${reason} (line ${line}, column ${column})`);
		this.name = "XmlError";
		this.line = line;
		this.column = column;
	}
}

type Open = {
	name: string;
	attributes: Map<string, string>;
	children: XmlElement[];
	text: string;
	line: number;
};

const NAME = /[A-Za-z_:\u00C0-\uFFFD][\w:.\-\u00B7-\uFFFD]*/y;
const SPACE = /[ \t\r\n]*/y;
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The document element of `source`; with `rootOnly`, its start tag alone (its content is neither read nor checked). */
export function parseXml(source: string, options: { readonly rootOnly?: boolean } = {}): XmlElement {
	let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
	let lineAt = 0;
	let line = 1;
	const lineOf = (offset: number): number => {
		// Offsets only grow, so every line break is counted once.
		for (let next = source.indexOf("\n", lineAt); next !== -1 && next < offset; next = source.indexOf("\n", lineAt)) {
			line++;
			lineAt = next + 1;
		}
		return line;
	};
	const fail = (reason: string, offset = at): never => {
		const before = source.slice(0, offset);
		throw new XmlError(reason, before.split("\n").length, offset - before.lastIndexOf("\n"));
	};
	const match = (pattern: RegExp): string => {
		pattern.lastIndex = at;
		const found = pattern.exec(source)?.[0] ?? "";
		at += found.length;
		return found;
	};
	const past = (end: string, what: string): string => {
		const stop = source.indexOf(end, at);
		if (stop === -1) return fail(`${what} is not closed`);
		const body = source.slice(at, stop);
		at = stop + end.length;
		return body;
	};
	const decoded = (raw: string, offset: number): string =>
		raw.includes("&")
			? raw.replace(/&([^;&\s]*)(;?)/g, (_whole, name: string, end: string, index: number) => {
					const numeric = /^#(?:x([0-9a-fA-F]+)|(\d+))$/.exec(name);
					const code =
						numeric === null ? undefined : Number.parseInt(numeric[1] ?? numeric[2]!, numeric[1] ? 16 : 10);
					const text =
						code === undefined
							? Object.hasOwn(ENTITIES, name)
								? ENTITIES[name]
								: undefined
							: code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
								? String.fromCodePoint(code)
								: undefined;
					if (end === "" || text === undefined)
						return fail(`"&${name.slice(0, 20)}" is no XML entity: write a plain & as &amp;`, offset + index);
					return text;
				})
			: raw;
	const stack: Open[] = [];
	let root: XmlElement | undefined;
	const close = (open: Open): void => {
		const element: XmlElement = { ...open, text: open.text.trim() === "" ? "" : open.text };
		const parent = stack.at(-1);
		if (parent === undefined) root = element;
		else parent.children.push(element);
	};
	while (at < source.length) {
		const top = stack.at(-1);
		if (source[at] !== "<") {
			const start = at;
			const stop = source.indexOf("<", at);
			at = stop === -1 ? source.length : stop;
			const text = decoded(source.slice(start, at), start);
			if (top !== undefined) top.text += text;
			else if (text.trim() !== "") fail("Text outside the document element", start);
			continue;
		}
		const start = at;
		if (source.startsWith("<!--", at)) {
			at += 4;
			past("-->", "A comment");
		} else if (source.startsWith("<![CDATA[", at)) {
			if (top === undefined) return fail("Text outside the document element");
			at += 9;
			top.text += past("]]>", "A CDATA section");
		} else if (source.startsWith("<?", at)) {
			at += 2;
			past("?>", "A processing instruction");
		} else if (source.startsWith("<!DOCTYPE", at)) {
			const body = past(">", "The DOCTYPE");
			if (body.includes("[")) fail("A DOCTYPE with declarations of its own is not read", start);
		} else if (source.startsWith("</", at)) {
			at += 2;
			const name = match(NAME);
			match(SPACE);
			if (source[at] !== ">") fail(`The end tag </${name} is not closed`, start);
			at++;
			if (top === undefined) return fail(`</${name}> closes nothing`, start);
			if (top.name !== name) fail(`</${name}> closes <${top.name}> opened on line ${top.line}`, start);
			stack.pop();
			close(top);
		} else {
			if (root !== undefined) fail("More than one document element", start);
			at++;
			const name = match(NAME);
			if (name === "") fail("A < that starts no tag: write it as &lt;", start);
			const open: Open = { name, attributes: new Map(), children: [], text: "", line: lineOf(start) };
			for (;;) {
				const spaced = match(SPACE) !== "";
				if (at >= source.length) fail(`The tag <${name} is not closed`, start);
				const ends = source.startsWith("/>", at);
				if (ends || source[at] === ">") {
					at += ends ? 2 : 1;
					if (options.rootOnly === true) return open;
					if (ends) close(open);
					else stack.push(open);
					break;
				}
				const attribute = spaced ? match(NAME) : "";
				if (attribute === "") fail(`An attribute of <${name}> is malformed`);
				match(SPACE);
				if (source[at] !== "=") fail(`Attribute ${attribute} of <${name}> has no value`);
				at++;
				match(SPACE);
				const quote = source[at];
				if (quote !== '"' && quote !== "'") return fail(`The value of ${attribute} is not quoted`);
				at++;
				const from = at;
				const raw = past(quote, `The value of ${attribute}`);
				if (raw.includes("<")) fail(`A < in the value of ${attribute}: write it as &lt;`, from + raw.indexOf("<"));
				if (open.attributes.has(attribute)) fail(`Attribute ${attribute} of <${name}> is written twice`, from);
				open.attributes.set(attribute, decoded(raw.replace(/\r\n|[\r\n\t]/g, " "), from));
			}
		}
	}
	const left = stack.at(-1);
	if (left !== undefined) fail(`<${left.name}> opened on line ${left.line} is never closed`);
	return root ?? fail("There is no document element");
}

const ESCAPES: Readonly<Record<string, string>> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"\n": "&#10;",
	"\r": "&#13;",
	"\t": "&#9;",
};

/** `element` as text, one element per line, indented by two spaces; an element holding text keeps it as it is. */
export function writeXml(element: XmlElement, indent = ""): string {
	const attributes = [...element.attributes]
		.map(([name, value]) => ` ${name}="${value.replace(/[&<>"\n\r\t]/g, (found) => ESCAPES[found]!)}"`)
		.join("");
	const text = element.text.replace(/[&<>\r]/g, (found) => ESCAPES[found]!);
	if (element.children.length === 0)
		return text === ""
			? `${indent}<${element.name}${attributes} />`
			: `${indent}<${element.name}${attributes}>${text}</${element.name}>`;
	const children = element.children.map((child) => writeXml(child, `${indent}  `)).join("\n");
	return `${indent}<${element.name}${attributes}>${text}\n${children}\n${indent}</${element.name}>`;
}

/** An element named `name` with `attributes` and `children`, of no source line. */
export function element(
	name: string,
	attributes: Iterable<readonly [string, string]> = [],
	children: readonly XmlElement[] = [],
): XmlElement {
	return { name, attributes: new Map(attributes), children, text: "", line: 0 };
}
