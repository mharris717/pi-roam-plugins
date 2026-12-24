// Writes an Office file: its parts zipped with their content types and relationships, and what the document says of
// itself. The writers of workbooks and documents give the parts.

import { strToU8, zipSync } from "fflate";

/** What a written document says of itself. */
export type Said = { readonly title?: string | undefined; readonly author?: string | undefined };

/** A part: its name, its content (XML text, or a picture's bytes) and its content type, unless its extension says it. */
export type Part = { readonly name: string; readonly content: string | Uint8Array; readonly type?: string };

/** A relationship to write: its id, its kind (the type's last segment), its target, and whether it is outside. */
export type Link = {
	readonly id: string;
	readonly type: string;
	readonly target: string;
	readonly external?: boolean;
};

export const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

/** The Office file whose main part is `main`, with `parts` beside it. */
export function packed(main: Part, parts: readonly Part[], { title, author }: Said, now: Date): Uint8Array {
	const written = now.toISOString().replace(/\.\d+Z$/, "Z");
	const core =
		`${DECLARATION}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
		'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
		(title ? `<dc:title>${escaped(title)}</dc:title>` : "") +
		(author ? `<dc:creator>${escaped(author)}</dc:creator>` : "") +
		`<dcterms:created xsi:type="dcterms:W3CDTF">${written}</dcterms:created>` +
		`<dcterms:modified xsi:type="dcterms:W3CDTF">${written}</dcterms:modified></cp:coreProperties>`;
	const all: readonly Part[] = [
		main,
		...parts,
		{
			name: "docProps/core.xml",
			content: core,
			type: "application/vnd.openxmlformats-package.core-properties+xml",
		},
		{
			name: "_rels/.rels",
			content: relationships([
				{ id: "rId1", type: "officeDocument", target: main.name },
				{ id: "rId2", type: "core-properties", target: "docProps/core.xml" },
			]),
		},
	];
	const types =
		`${DECLARATION}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
		'<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
		'<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>' +
		all.map(({ name, type }) => (type ? `<Override PartName="/${name}" ContentType="${type}"/>` : "")).join("") +
		"</Types>";
	const files: Record<string, Uint8Array> = { "[Content_Types].xml": strToU8(types) };
	for (const { name, content } of all) files[name] = typeof content === "string" ? strToU8(content) : content;
	return zipSync(files, { mtime: now });
}

/** The relationships part that holds `links`. */
export function relationships(links: readonly Link[]): string {
	const kind = (type: string) =>
		type === "core-properties" ? `${PACKAGE}/relationships/metadata/${type}` : `${RELATIONSHIPS}/${type}`;
	return `${DECLARATION}<Relationships xmlns="${PACKAGE}/relationships">${links
		.map(
			({ id, type, target, external }) =>
				`<Relationship Id="${id}" Type="${kind(type)}" Target="${escaped(target)}"${external ? ' TargetMode="External"' : ""}/>`,
		)
		.join("")}</Relationships>`;
}

/** `text` for XML, the characters it can't hold left out. */
export function escaped(text: string): string {
	return (
		text
			// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters XML refuses.
			.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
			.toWellFormed()
			.replaceAll("&", "&amp;")
			.replaceAll("<", "&lt;")
			.replaceAll(">", "&gt;")
			.replaceAll('"', "&quot;")
	);
}
