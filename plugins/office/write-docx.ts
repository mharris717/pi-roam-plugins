// Writes a Word document from Markdown, the form `read` gives one in: headings, lists, tables, quotes, code, links and
// pictures, as Word's own styles, so its outline and its style menu work.

import { lexer, type Token, type Tokens } from "marked";
import { safeLink } from "./package-file.ts";
import {
	DECLARATION,
	escaped,
	type Link,
	type Part,
	packed,
	RELATIONSHIPS,
	relationships,
	type Said,
} from "./write-package.ts";

/** A picture to put in: its bytes, its format, and its size in pixels. */
export type PictureToWrite = {
	readonly bytes: Uint8Array;
	readonly format: "png" | "jpeg" | "gif";
	readonly width: number;
	readonly height: number;
};

export type DocumentOptions = Said & { readonly paper?: "a4" | "letter" | undefined };

/** Word's units: twentieths of a point for lengths, and 9,525 to a pixel for pictures. */
const PAPERS = { a4: { width: 11_906, height: 16_838 }, letter: { width: 12_240, height: 15_840 } } as const;
const MARGIN = 1_440;
const PIXEL = 9_525;
/** The bullet list's number; the ordered lists follow it. */
const BULLETS = 1;
const LEVELS = 9;

const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";

/** The addresses of the pictures `markdown` names, each once. */
export function picturesIn(markdown: string): string[] {
	const found = new Set<string>();
	const visit = (tokens: readonly Token[]) => {
		for (const token of tokens) {
			if (token.type === "image") found.add((token as Tokens.Image).href);
			for (const inner of innerOf(token)) visit(inner);
		}
	};
	visit(lexer(markdown));
	return [...found];
}

function innerOf(token: Token): Token[][] {
	if (token.type === "list") return (token as Tokens.List).items.map((item) => item.tokens);
	if (token.type === "table") {
		const { header, rows } = token as Tokens.Table;
		return [header, ...rows].flatMap((row) => row.map((cell) => cell.tokens));
	}
	return "tokens" in token && token.tokens !== undefined ? [token.tokens] : [];
}

/** How a stretch of text looks. */
type Marks = {
	readonly bold?: true;
	readonly italic?: true;
	readonly strike?: true;
	readonly code?: true;
	readonly link?: true;
};

/** Where a block stands: its list's number and level, or in a quote. */
type Place = {
	readonly list?: { readonly id: number; readonly level: number };
	readonly quote?: true;
	readonly cell?: true;
};

/** The Word document of `markdown`; `pictures` by the address the text names them by. */
export function writeDocument(
	markdown: string,
	{ title, author, paper = "a4" }: DocumentOptions,
	pictures: ReadonlyMap<string, PictureToWrite>,
	now: Date,
): Uint8Array {
	const links: Link[] = [
		{ id: "rId1", type: "styles", target: "styles.xml" },
		{ id: "rId2", type: "numbering", target: "numbering.xml" },
	];
	const media: Part[] = [];
	const placed = new Map<string, string>();
	/** The first number of each ordered list, by its place after the bullets. */
	const starts: number[] = [];
	const page = PAPERS[paper];
	const textWidth = page.width - 2 * MARGIN;
	let drawings = 0;

	const related = (link: Omit<Link, "id">): string => {
		const id = `rId${links.length + 1}`;
		links.push({ id, ...link });
		return id;
	};

	const picture = ({ href, text }: Tokens.Image): string | undefined => {
		const found = pictures.get(href);
		if (found === undefined) return undefined;
		let id = placed.get(href);
		if (id === undefined) {
			const name = `media/image${media.length + 1}.${found.format}`;
			media.push({ name: `word/${name}`, content: found.bytes });
			id = related({ type: "image", target: name });
			placed.set(href, id);
		}
		const scale = Math.min(1, textWidth / 15 / found.width);
		const size = `cx="${Math.round(found.width * scale * PIXEL)}" cy="${Math.round(found.height * scale * PIXEL)}"`;
		const said = `id="${++drawings}" name="Picture ${drawings}" descr="${escaped(plain(text))}"`;
		return (
			`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:docPr ${said}/>` +
			'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
			`<pic:nvPicPr><pic:cNvPr ${said}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
			`<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
			"</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
		);
	};

	const inline = (tokens: readonly Token[], marks: Marks = {}): string =>
		tokens
			.map((token): string => {
				switch (token.type) {
					case "strong":
						return inline((token as Tokens.Strong).tokens, { ...marks, bold: true });
					case "em":
						return inline((token as Tokens.Em).tokens, { ...marks, italic: true });
					case "del":
						return inline((token as Tokens.Del).tokens, { ...marks, strike: true });
					case "codespan":
						return run((token as Tokens.Codespan).text, { ...marks, code: true });
					case "br":
						return "<w:r><w:br/></w:r>";
					case "link": {
						const { href, tokens: inner } = token as Tokens.Link;
						const address = safeLink(href);
						if (address === undefined) return inline(inner, marks);
						const id = related({ type: "hyperlink", target: address, external: true });
						return `<w:hyperlink r:id="${id}" w:history="1">${inline(inner, { ...marks, link: true })}</w:hyperlink>`;
					}
					case "image": {
						const image = token as Tokens.Image;
						return picture(image) ?? run(`[picture${image.text ? `: ${plain(image.text)}` : ""}]`, marks);
					}
					case "html":
						// `<br>` is how a table's cell breaks a line; any other tag stands as it is written.
						return /^<br\s*\/?>$/i.test(token.raw.trim()) ? "<w:r><w:br/></w:r>" : run(token.raw, marks);
					default: {
						const { tokens: inner, text } = token as Tokens.Text;
						return inner === undefined ? run(plain(text ?? token.raw), marks) : inline(inner, marks);
					}
				}
			})
			.join("");

	const blocks = (tokens: readonly Token[], place: Place): string =>
		tokens
			.map((token): string => {
				switch (token.type) {
					case "space":
					case "def":
						return "";
					case "heading": {
						const { depth, tokens: inner } = token as Tokens.Heading;
						return paragraph(`<w:pStyle w:val="Heading${depth}"/>`, inline(inner));
					}
					case "paragraph":
					case "text": {
						const { tokens: inner, text } = token as Tokens.Paragraph;
						return paragraph(styleAt(place), inner === undefined ? run(plain(text), {}) : inline(inner));
					}
					case "code":
						return (token as Tokens.Code).text
							.split("\n")
							.map((line) => paragraph('<w:pStyle w:val="Code"/>', run(line, {})))
							.join("");
					case "blockquote":
						return blocks((token as Tokens.Blockquote).tokens, { ...place, quote: true });
					case "hr":
						return paragraph(
							'<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="A6A6A6"/></w:pBdr>',
							"",
						);
					case "list":
						return list(token as Tokens.List, place);
					case "table":
						return table(token as Tokens.Table);
					case "html":
						return /^<!--[\s\S]*-->\s*$/.test(token.raw.trim())
							? ""
							: paragraph(styleAt(place), run(token.raw.trim(), {}));
					default:
						return paragraph(styleAt(place), run(token.raw.trim(), {}));
				}
			})
			.join("");

	const list = ({ ordered, start, items }: Tokens.List, place: Place): string => {
		const level = Math.min(LEVELS - 1, place.list === undefined ? 0 : place.list.level + 1);
		const id = ordered ? BULLETS + starts.push(typeof start === "number" ? start : 1) : BULLETS;
		return items
			.map(({ tokens, task, checked }) => {
				const inner = tokens.filter((token) => token.type !== "checkbox");
				const [first, ...rest] = inner;
				const said = first?.type === "text" || first?.type === "paragraph";
				const words = said ? ((first as Tokens.Paragraph).tokens ?? []) : [];
				const box = task ? run(checked ? "☒ " : "☐ ", {}) : "";
				const marked = `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`;
				return (
					paragraph(marked, box + inline(words)) + blocks(said ? rest : inner, { ...place, list: { id, level } })
				);
			})
			.join("");
	};

	const table = ({ header, align, rows }: Tokens.Table): string => {
		const width = Math.floor(textWidth / Math.max(1, header.length));
		const line = (cells: readonly Tokens.TableCell[], head: boolean) =>
			`<w:tr>${head ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells
				.map(({ tokens }, at) => {
					const side = align[at] === "right" ? "right" : align[at] === "center" ? "center" : undefined;
					const fill = head ? '<w:shd w:val="clear" w:color="auto" w:fill="E7ECF3"/>' : "";
					return (
						`<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${fill}</w:tcPr>` +
						`${paragraph(`<w:spacing w:after="0"/>${side ? `<w:jc w:val="${side}"/>` : ""}`, inline(tokens, head ? { bold: true } : {}))}</w:tc>`
					);
				})
				.join("")}</w:tr>`;
		return (
			'<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr>' +
			`<w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(header.length)}</w:tblGrid>` +
			// Word joins two tables without a paragraph between them.
			`${line(header, true)}${rows.map((row) => line(row, false)).join("")}</w:tbl>${paragraph('<w:spacing w:after="0"/>', "")}`
		);
	};

	const body = blocks(lexer(markdown), {});
	const document =
		`${DECLARATION}<w:document xmlns:w="${MAIN}" xmlns:r="${RELATIONSHIPS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
		'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
		`<w:body>${body}<w:sectPr><w:pgSz w:w="${page.width}" w:h="${page.height}"/>` +
		`<w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
	return packed(
		{ name: "word/document.xml", content: document, type: `${TYPE}.document.main+xml` },
		[
			{ name: "word/styles.xml", content: STYLES, type: `${TYPE}.styles+xml` },
			{ name: "word/numbering.xml", content: numbering(starts), type: `${TYPE}.numbering+xml` },
			...media,
			{ name: "word/_rels/document.xml.rels", content: relationships(links) },
		],
		{ title, author },
		now,
	);
}

/** A paragraph's properties by where it stands: in a list's item, under its text. */
function styleAt({ list, quote }: Place): string {
	if (list !== undefined) return `<w:pStyle w:val="ListParagraph"/><w:ind w:left="${720 * (list.level + 1)}"/>`;
	return quote ? '<w:pStyle w:val="Quote"/>' : "";
}

function paragraph(properties: string, runs: string): string {
	return `<w:p>${properties === "" ? "" : `<w:pPr>${properties}</w:pPr>`}${runs}</w:p>`;
}

function run(text: string, { bold, italic, strike, code, link }: Marks): string {
	const marks =
		(code ? '<w:rStyle w:val="CodeText"/>' : link ? '<w:rStyle w:val="Hyperlink"/>' : "") +
		(bold ? "<w:b/>" : "") +
		(italic ? "<w:i/>" : "") +
		(strike ? "<w:strike/>" : "");
	// A line break in Markdown's source is a space; code keeps its own.
	const words = code ? text : text.replace(/\n/g, " ");
	return `<w:r>${marks === "" ? "" : `<w:rPr>${marks}</w:rPr>`}<w:t xml:space="preserve">${escaped(words)}</w:t></w:r>`;
}

/** `text` with the character references Markdown allows in it. */
function plain(text: string): string {
	return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (match, number, hex, name) => {
		if (name !== undefined) return ENTITIES[name] ?? match;
		const code = number === undefined ? Number.parseInt(hex, 16) : Number(number);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
	});
}

const ENTITIES: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: "\u00a0",
	ndash: "–",
	mdash: "—",
	hellip: "…",
	copy: "©",
	euro: "€",
};

/** The numbering of the bullets, and of an ordered list from each of `starts`. */
function numbering(starts: readonly number[]): string {
	const levels = (levelOf: (at: number) => string) =>
		Array.from({ length: LEVELS }, (_, at) => {
			const indent = `<w:pPr><w:ind w:left="${720 * (at + 1)}" w:hanging="360"/></w:pPr>`;
			return `<w:lvl w:ilvl="${at}"><w:start w:val="1"/>${levelOf(at)}<w:lvlJc w:val="left"/>${indent}</w:lvl>`;
		}).join("");
	const orders = ["decimal", "lowerLetter", "lowerRoman"];
	const number = (id: number, kind: number, start?: number) => {
		const override =
			start === undefined
				? ""
				: Array.from(
						{ length: LEVELS },
						(_, at) => `<w:lvlOverride w:ilvl="${at}"><w:startOverride w:val="${start}"/></w:lvlOverride>`,
					).join("");
		return `<w:num w:numId="${id}"><w:abstractNumId w:val="${kind}"/>${override}</w:num>`;
	};
	return (
		`${DECLARATION}<w:numbering xmlns:w="${MAIN}">` +
		`<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels((at) => `<w:numFmt w:val="bullet"/><w:lvlText w:val="${["•", "◦", "▪"][at % 3]}"/>`)}</w:abstractNum>` +
		`<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${levels((at) => `<w:numFmt w:val="${orders[at % 3]}"/><w:lvlText w:val="%${at + 1}."/>`)}</w:abstractNum>` +
		`${number(BULLETS, 0)}${starts.map((start, at) => number(BULLETS + 1 + at, 1, start)).join("")}</w:numbering>`
	);
}

const STYLES = (() => {
	const fonts = (name: string) => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:cs="${name}"/>`;
	const style = (id: string, name: string, properties: string, look: string, more = "") =>
		`<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${more}<w:qFormat/><w:pPr>${properties}</w:pPr><w:rPr>${look}</w:rPr></w:style>`;
	const sizes = [40, 32, 28, 24, 22, 22];
	const headings = sizes
		.map((size, at) =>
			style(
				`Heading${at + 1}`,
				`heading ${at + 1}`,
				`<w:keepNext/><w:spacing w:before="${at === 0 ? 360 : 240}" w:after="80"/><w:outlineLvl w:val="${at}"/>`,
				`<w:b/><w:color w:val="1F3864"/><w:sz w:val="${size}"/>`,
				'<w:next w:val="Normal"/>',
			),
		)
		.join("");
	const line = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
	const grey = '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>';
	return (
		`${DECLARATION}<w:styles xmlns:w="${MAIN}"><w:docDefaults><w:rPrDefault><w:rPr>${fonts("Calibri")}<w:sz w:val="22"/></w:rPr></w:rPrDefault>` +
		'<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
		'<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
		'<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>' +
		'<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/>' +
		'<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
		headings +
		style("ListParagraph", "List Paragraph", '<w:ind w:left="720"/><w:contextualSpacing/>', "") +
		style(
			"Quote",
			"Quote",
			'<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="BFBFBF"/></w:pBdr><w:ind w:left="360"/>',
			'<w:i/><w:color w:val="404040"/>',
		) +
		style(
			"Code",
			"Code",
			`${grey}<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>`,
			`${fonts("Consolas")}<w:sz w:val="19"/>`,
		) +
		`<w:style w:type="character" w:styleId="CodeText"><w:name w:val="Code Text"/><w:rPr>${fonts("Consolas")}<w:sz w:val="20"/>${grey}</w:rPr></w:style>` +
		'<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>' +
		`<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(line).join("")}</w:tblBorders></w:tblPr></w:style></w:styles>`
	);
})();

/** Picture `bytes` with its format and size, read from its head; `undefined` for what Word takes no picture of. */
export function pictureFrom(bytes: Uint8Array): PictureToWrite | undefined {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const sized = (format: PictureToWrite["format"], width: number, height: number) =>
		width > 0 && height > 0 ? { bytes, format, width, height } : undefined;
	if (bytes.length > 24 && view.getUint32(0) === 0x89504e47)
		return sized("png", view.getUint32(16), view.getUint32(20));
	if (bytes.length > 10 && view.getUint32(0) === 0x47494638)
		return sized("gif", view.getUint16(6, true), view.getUint16(8, true));
	if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return undefined;
	// A JPEG's size stands in its frame's segment, after any others.
	for (let at = 2; at + 9 < bytes.length; ) {
		if (bytes[at] !== 0xff) return undefined;
		const marker = bytes[at + 1] ?? 0;
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
			return sized("jpeg", view.getUint16(at + 7), view.getUint16(at + 5));
		at += 2 + view.getUint16(at + 2);
	}
	return undefined;
}
