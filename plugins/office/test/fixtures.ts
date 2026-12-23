// Office files made in memory for the tests: only the parts a case needs, as Office writes them.

import { strToU8, zipSync } from "fflate";

const TYPES = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SPACES =
	'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
	'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
	'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
	'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

/** A one-pixel PNG. */
export const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

/** A part's relationships: each its id, its kind and its target; a target with a scheme is outside the file. */
export function relations(...all: readonly (readonly [id: string, type: string, target: string])[]): string {
	const each = all.map(
		([id, type, target]) =>
			`<Relationship Id="${id}" Type="${TYPES}/${type}" Target="${target}"${
				/^\w+:/.test(target) ? ' TargetMode="External"' : ""
			}/>`,
	);
	return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${each.join("")}</Relationships>`;
}

/** An Office file of `parts`, its main part `main`. */
export function office(main: string, parts: Readonly<Record<string, string | Uint8Array>>): Uint8Array {
	const files: Record<string, Uint8Array> = { "_rels/.rels": strToU8(relations(["rId1", "officeDocument", main])) };
	for (const [name, content] of Object.entries(parts))
		files[name] = typeof content === "string" ? strToU8(content) : content;
	return zipSync(files);
}

/** A Word document with `body`, and other parts. */
export function word(body: string, parts: Readonly<Record<string, string | Uint8Array>> = {}): Uint8Array {
	return office("word/document.xml", {
		"word/document.xml": `<w:document ${SPACES}><w:body>${body}</w:body></w:document>`,
		...parts,
	});
}

/** A paragraph of `text`, with paragraph properties `properties`. */
export function paragraph(text: string, properties = ""): string {
	return `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

/** `content` as Word part `name` ("footnotes"). */
export function wordPart(name: string, content: string): string {
	return `<w:${name} ${SPACES}>${content}</w:${name}>`;
}

export type SheetSpec = { readonly name: string; readonly state?: string; readonly xml: string };

/** A workbook of `sheets` (each its rows and what follows them), with number formats 164 and on, one style each. */
export function workbook(
	sheets: readonly SheetSpec[],
	{ shared = [], formats = [], properties = "" }: { shared?: string[]; formats?: string[]; properties?: string } = {},
): Uint8Array {
	const parts: Record<string, string> = {
		"xl/workbook.xml": `<workbook ${SPACES}><workbookPr ${properties}/><sheets>${sheets
			.map(
				({ name, state }, at) =>
					`<sheet name="${name}" sheetId="${at + 1}" r:id="s${at}"${state ? ` state="${state}"` : ""}/>`,
			)
			.join("")}</sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": relations(
			...sheets.map((_, at) => [`s${at}`, "worksheet", `worksheets/sheet${at}.xml`] as const),
			["shared", "sharedStrings", "sharedStrings.xml"],
			["styles", "styles", "styles.xml"],
		),
		"xl/sharedStrings.xml": `<sst>${shared.join("")}</sst>`,
		"xl/styles.xml": `<styleSheet><numFmts>${formats
			.map((code, at) => `<numFmt numFmtId="${164 + at}" formatCode="${code}"/>`)
			.join("")}</numFmts><cellXfs><xf numFmtId="0"/>${formats
			.map((_, at) => `<xf numFmtId="${164 + at}"/>`)
			.join("")}</cellXfs></styleSheet>`,
	};
	for (const [at, { xml }] of sheets.entries())
		parts[`xl/worksheets/sheet${at}.xml`] = `<worksheet ${SPACES}>${xml}</worksheet>`;
	return office("xl/workbook.xml", parts);
}

/** A deck of `slides` (each its shapes), all on one layout and master with a title and a body. */
export function deck(
	slides: readonly { readonly shapes: string; readonly show?: "0"; readonly notes?: string }[],
	parts: Readonly<Record<string, string | Uint8Array>> = {},
): Uint8Array {
	const tree = (shapes: string) =>
		`<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld>`;
	const files: Record<string, string | Uint8Array> = {
		"ppt/presentation.xml": `<p:presentation ${SPACES}><p:sldIdLst>${slides
			.map((_, at) => `<p:sldId id="${256 + at}" r:id="s${at}"/>`)
			.join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
		"ppt/_rels/presentation.xml.rels": relations(
			...slides.map((_, at) => [`s${at}`, "slide", `slides/slide${at}.xml`] as const),
		),
		"ppt/slideLayouts/layout.xml": `<p:sldLayout ${SPACES}>${tree(
			shape(
				'<p:ph type="title"/>',
				"",
				'<a:xfrm><a:off x="127000" y="254000"/><a:ext cx="1270000" cy="635000"/></a:xfrm>',
			),
		)}</p:sldLayout>`,
		"ppt/slideLayouts/_rels/layout.xml.rels": relations(["m", "slideMaster", "../slideMasters/master.xml"]),
		"ppt/slideMasters/master.xml":
			`<p:sldMaster ${SPACES}>${tree(shape('<p:ph type="title"/>', "") + shape('<p:ph type="body"/>', ""))}` +
			'<p:clrMap bg1="lt1" tx1="dk1" accent1="accent1"/><p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400">' +
			'<a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>' +
			'<a:lvl1pPr><a:buChar char="•"/><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>',
		"ppt/slideMasters/_rels/master.xml.rels": relations(["t", "theme", "../theme/theme.xml"]),
		"ppt/theme/theme.xml":
			`<a:theme ${SPACES}><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="112233"/></a:dk1>` +
			'<a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>',
	};
	for (const [at, { shapes, show, notes }] of slides.entries()) {
		files[`ppt/slides/slide${at}.xml`] = `<p:sld ${SPACES}${show ? ` show="${show}"` : ""}>${tree(shapes)}</p:sld>`;
		files[`ppt/slides/_rels/slide${at}.xml.rels`] = relations(
			["layout", "slideLayout", "../slideLayouts/layout.xml"],
			["notes", "notesSlide", `../notesSlides/notes${at}.xml`],
			["picture", "image", "../media/image.png"],
			["chart", "chart", "../charts/chart.xml"],
		);
		if (notes !== undefined)
			files[`ppt/notesSlides/notes${at}.xml`] =
				`<p:notes ${SPACES}>${tree(shape('<p:ph type="body"/>', text(notes)))}</p:notes>`;
	}
	return office("ppt/presentation.xml", { ...files, ...parts });
}

/** A shape: its placeholder (or none), its paragraphs, and its properties. */
export function shape(placeholder: string, paragraphs: string, properties = ""): string {
	return (
		`<p:sp><p:nvSpPr><p:cNvPr id="2" name="s"/><p:cNvSpPr/><p:nvPr>${placeholder}</p:nvPr></p:nvSpPr>` +
		`<p:spPr>${properties}</p:spPr><p:txBody><a:bodyPr/>${paragraphs}</p:txBody></p:sp>`
	);
}

/** A slide's paragraph of `words`. */
export function text(words: string, properties = ""): string {
	return `<a:p>${properties}<a:r><a:rPr/><a:t>${words}</a:t></a:r></a:p>`;
}

/** A PDF of `pages`, each a content stream's text operators in 12-point Helvetica, with a text field `field` filled in. */
export function pdf(
	pages: readonly string[],
	info = "",
	field?: { readonly name: string; readonly value: string },
): Uint8Array {
	const fieldAt = 5 + pages.length * 2;
	const objects = [
		`<< /Type /Catalog /Pages 2 0 R ${field ? `/AcroForm << /Fields [${fieldAt} 0 R] >>` : ""} >>`,
		`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, at) => `${5 + at * 2} 0 R`).join(" ")}] >>`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		`<< ${info} >>`,
		...pages.flatMap((content, at) => {
			const stream = `BT /F1 12 Tf ${content} ET`;
			return [
				`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6 + at * 2} 0 R ${field && at === 0 ? `/Annots [${fieldAt} 0 R]` : ""} >>`,
				`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
			];
		}),
		...(field === undefined
			? []
			: [
					`<< /Type /Annot /Subtype /Widget /FT /Tx /T (${field.name}) /V (${field.value}) /Rect [72 500 200 520] /P 5 0 R >>`,
				]),
	];
	let file = "%PDF-1.4\n";
	const offsets = objects.map((object, at) => {
		const offset = file.length;
		file += `${at + 1} 0 obj\n${object}\nendobj\n`;
		return offset;
	});
	const start = file.length;
	file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets) file += `${String(offset).padStart(10, "0")} 00000 n \n`;
	file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${start}\n%%EOF\n`;
	return strToU8(file);
}

/** An OpenDocument spreadsheet with `body` as its sheets, after its automatic styles `styles`. */
export function openSheet(body: string, styles = "", parts: Readonly<Record<string, string>> = {}): Uint8Array {
	const spaces = ["office", "table", "text", "style"].map((name) => `xmlns:${name}="${name}"`).join(" ");
	const files: Record<string, string> = {
		mimetype: "application/vnd.oasis.opendocument.spreadsheet",
		"content.xml":
			`<office:document-content ${spaces}><office:automatic-styles>${styles}</office:automatic-styles>` +
			`<office:body><office:spreadsheet>${body}</office:spreadsheet></office:body></office:document-content>`,
		...parts,
	};
	return zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])));
}

/** The chart part of a deck or a document: `plot` its plot area, after a title when it has one. */
export function chartPart(plot: string, title = ""): string {
	const said =
		title === "" ? "" : `<c:title><c:tx><c:rich><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title>`;
	return `<c:chartSpace xmlns:c="c" ${SPACES}><c:chart>${said}<c:plotArea>${plot}</c:plotArea><c:legend/></c:chart></c:chartSpace>`;
}

/** A chart's series `name` of `values` by `categories`. */
export function series(index: number, name: string, categories: readonly string[], values: readonly number[]): string {
	const points = (all: readonly (string | number)[]) =>
		all.map((value, at) => `<c:pt idx="${at}"><c:v>${value}</c:v></c:pt>`).join("");
	return (
		`<c:ser><c:idx val="${index}"/><c:tx><c:v>${name}</c:v></c:tx><c:cat><c:strCache>${points(categories)}</c:strCache></c:cat>` +
		`<c:val><c:numCache><c:formatCode>General</c:formatCode>${points(values)}</c:numCache></c:val></c:ser>`
	);
}

/** The frame that places a slide's chart. */
export const CHART_FRAME =
	'<p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="5080000" cy="2540000"/></p:xfrm><a:graphic><a:graphicData><c:chart xmlns:c="c" r:id="chart"/></a:graphicData></a:graphic></p:graphicFrame>';
