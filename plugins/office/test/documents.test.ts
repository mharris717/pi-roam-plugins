import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect, PART_CHARACTERS, readCells, readText } from "../extract.ts";
import { partsOf } from "../markdown.ts";
import { openPackage } from "../package-file.ts";
import { openDeck } from "../pptx.ts";
import { columnName, rangeOf, shifted } from "../xlsx.ts";
import { deck, office, paragraph, pdf, relations, shape, text, word, wordPart, workbook } from "./fixtures.ts";

const markdown = async (bytes: Uint8Array, options = {}) => (await readText(bytes, options)).markdown;

describe("Word documents", () => {
	it("reads headings by their style, runs' marks, links and line breaks", async () => {
		const styles =
			'<w:style w:type="paragraph" w:styleId="Kop1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style>' +
			'<w:style w:type="paragraph" w:styleId="Own"><w:name w:val="Own"/><w:basedOn w:val="Kop1"/></w:style>';
		const bytes = word(
			paragraph("One", '<w:pStyle w:val="Kop1"/>') +
				paragraph("Two", '<w:pStyle w:val="Own"/>') +
				'<w:p><w:r><w:t xml:space="preserve">a </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">bold </w:t></w:r>' +
				'<w:r><w:rPr><w:b w:val="0"/><w:i/></w:rPr><w:t>slant</w:t></w:r><w:r><w:br/><w:t>next</w:t></w:r>' +
				'<w:hyperlink r:id="web"><w:r><w:t>site</w:t></w:r></w:hyperlink>' +
				'<w:hyperlink r:id="bad"><w:r><w:t>bad</w:t></w:r></w:hyperlink></w:p>',
			{
				"word/styles.xml": wordPart("styles", styles),
				"word/_rels/document.xml.rels": relations(
					["st", "styles", "styles.xml"],
					["web", "hyperlink", "https://example.com/"],
					["bad", "hyperlink", "javascript:alert(1)"],
				),
			},
		);
		assert.equal(await markdown(bytes), "# One\n\n# Two\n\na **bold** *slant*\nnext[site](https://example.com/)bad");
	});

	it("counts nested lists, restarts and bullets", async () => {
		const level = (at: number, format: string, pattern: string) =>
			`<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${pattern}"/></w:lvl>`;
		const numbering =
			`<w:abstractNum w:abstractNumId="0">${level(0, "decimal", "%1.")}${level(1, "lowerLetter", "%1.%2)")}</w:abstractNum>` +
			`<w:abstractNum w:abstractNumId="1">${level(0, "bullet", "\uF0B7")}</w:abstractNum>` +
			'<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
			'<w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>';
		const item = (words: string, list: number, at = 0) =>
			paragraph(words, `<w:numPr><w:ilvl w:val="${at}"/><w:numId w:val="${list}"/></w:numPr>`);
		const bytes = word(
			item("a", 1) +
				item("b", 1, 1) +
				item("c", 1, 1) +
				item("d", 1) +
				item("e", 1, 1) +
				item("f", 2) +
				item("g", 3),
			{
				"word/numbering.xml": wordPart("numbering", numbering),
				"word/_rels/document.xml.rels": relations(["n", "numbering", "numbering.xml"]),
			},
		);
		assert.equal(await markdown(bytes), "1. a\n   - 1.a) b\n   - 1.b) c\n2. d\n   - 2.a) e\n- f\n5. g");
	});

	it("nests a list whose style's name says so", async () => {
		const bullet = (id: string, name: string, list: number) =>
			`<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:pPr><w:numPr><w:numId w:val="${list}"/></w:numPr></w:pPr></w:style>`;
		const level = '<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="-"/></w:lvl>';
		const lists = [1, 2].map((id) => `<w:abstractNum w:abstractNumId="${id}">${level}</w:abstractNum>`).join("");
		const numbers = [1, 2].map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`).join("");
		const bytes = word(paragraph("a", '<w:pStyle w:val="B"/>') + paragraph("b", '<w:pStyle w:val="B2"/>'), {
			"word/styles.xml": wordPart("styles", bullet("B", "List Bullet", 1) + bullet("B2", "List Bullet 2", 2)),
			"word/numbering.xml": wordPart("numbering", lists + numbers),
			"word/_rels/document.xml.rels": relations(["s", "styles", "styles.xml"], ["n", "numbering", "numbering.xml"]),
		});
		assert.equal(await markdown(bytes), "- a\n   - b");
	});

	it("spans merged cells and escapes bars", async () => {
		const cell = (words: string, properties = "") => `<w:tc><w:tcPr>${properties}</w:tcPr>${paragraph(words)}</w:tc>`;
		const bytes = word(
			`<w:tbl><w:tr>${cell("wide", '<w:gridSpan w:val="2"/>')}${cell("tall", '<w:vMerge w:val="restart"/>')}</w:tr>` +
				`<w:tr>${cell("a|b")}${cell("c")}${cell("", "<w:vMerge/>")}</w:tr></w:tbl>`,
		);
		assert.equal(await markdown(bytes), "| wide |  | tall |\n| --- | --- | --- |\n| a\\|b | c |  |");
	});

	it("reads tracked changes as accepted, leaves hidden text out, and gives notes and comments", async () => {
		const bytes = word(
			"<w:p><w:r><w:t>kept</w:t></w:r><w:ins><w:r><w:t> new</w:t></w:r></w:ins><w:del><w:r><w:delText>old</w:delText></w:r></w:del>" +
				'<w:r><w:rPr><w:vanish/></w:rPr><w:t>secret</w:t></w:r><w:r><w:footnoteReference w:id="7"/></w:r></w:p>' +
				'<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>clause</w:t></w:r><w:commentRangeEnd w:id="0"/></w:p>',
			{
				"word/footnotes.xml": wordPart("footnotes", `<w:footnote w:id="7">${paragraph("why")}</w:footnote>`),
				"word/comments.xml": wordPart(
					"comments",
					`<w:comment w:id="0" w:author="Ben">${paragraph("Check")}</w:comment>`,
				),
				"word/_rels/document.xml.rels": relations(
					["f", "footnotes", "footnotes.xml"],
					["c", "comments", "comments.xml"],
				),
			},
		);
		assert.equal(
			await markdown(bytes),
			"kept new[^1]\n\nclause\n\n[^1]: why\n\n## Comments\n\n- Ben on “clause”: Check",
		);
	});
});

describe("workbooks", () => {
	const row = (cells: string, at = 1) => `<row r="${at}">${cells}</row>`;

	it("gives values, dates and shared formulas, and shows them in their formats", async () => {
		const bytes = workbook(
			[
				{
					name: "Data",
					xml: `<sheetData>${row(
						'<c r="A1" t="s"><v>0</v></c><c r="B1" s="1"><v>46023</v></c><c r="C1" s="2"><v>1234.5</v></c>' +
							'<c r="D1" t="b"><v>1</v></c><c r="E1"><f t="shared" si="0" ref="E1:E2">C1*$C$1&amp;"C1"</f><v>3</v></c>',
					)}${row('<c r="C2"><v>2</v></c><c r="E2"><f t="shared" si="0"/><v>4</v></c>', 2)}</sheetData>`,
				},
			],
			{
				shared: ["<si><r><t>Rich</t></r><r><t> text</t></r><rPh><t>no</t></rPh></si>"],
				formats: ["dd/mm/yyyy", "#,##0.00"],
			},
		);
		assert.deepEqual(await readCells(bytes, {}), {
			sheet: "Data",
			range: "A1:E2",
			rows: [
				["Rich text", "2026-01-01", 1234.5, true, 3],
				[null, null, 2, null, 4],
			],
			formulas: [
				{ cell: "E1", formula: 'C1*$C$1&"C1"' },
				{ cell: "E2", formula: 'C2*$C$1&"C1"' },
			],
		});
		assert.match(await markdown(bytes), /\| 1 \| Rich text \| 01\/01\/2026 \| 1,234\.50 \| TRUE \| 3 \|/);
	});

	it("counts days from 1904 where the workbook does", async () => {
		const bytes = workbook([{ name: "S", xml: `<sheetData>${row('<c r="A1" s="1"><v>0</v></c>')}</sheetData>` }], {
			formats: ["yyyy-mm-dd"],
			properties: 'date1904="1"',
		});
		assert.deepEqual((await readCells(bytes, {})).rows, [["1904-01-01"]]);
	});

	it("pages a large sheet, skips hidden ones by default, and refuses what isn't there", async () => {
		const rows = Array.from({ length: 6_000 }, (_, at) => row(`<c><v>${at}</v></c>`, at + 1)).join("");
		const bytes = workbook([
			{ name: "Hidden", state: "hidden", xml: `<sheetData>${row('<c r="A1"><v>1</v></c>')}</sheetData>` },
			{ name: "Long", xml: `<sheetData>${rows}</sheetData>` },
		]);
		const first = await readCells(bytes, {});
		assert.deepEqual([first.sheet, first.range, first.more], ["Long", "A1:A5000", "A5001:A6000"]);
		const rest = await readCells(bytes, { range: first.more! });
		assert.deepEqual([rest.rows.length, rest.rows.at(-1), rest.more], [1_000, [5_999], undefined]);
		assert.match((await readText(bytes, { sheet: "long" })).note ?? "", /first 2000 rows of Long/);
		await assert.rejects(readCells(bytes, { sheet: "None" }), /no sheet “None”; it has “Hidden”, “Long”/);
		await assert.rejects(readCells(bytes, { range: "A:B" }), /no range/);
		assert.deepEqual((await inspect(bytes)).format, "xlsx");
	});

	it("names columns and ranges, and shifts formulas outside texts and names", () => {
		assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ["A", "Z", "AA", "ZZ", "AAA"]);
		assert.deepEqual(rangeOf("C3:A1"), { top: 0, left: 0, bottom: 2, right: 2 });
		assert.equal(rangeOf("A0"), undefined);
		assert.equal(shifted("LOG10(A1)+'A1 x'!B$2+$C3", 1, 1), "LOG10(B2)+'A1 x'!C$2+$C4");
	});
});

describe("decks", () => {
	const title = shape('<p:ph type="title"/>', text("Plan"));

	it("reads titles, lists, notes, tables and charts' data in slide order", async () => {
		const table =
			'<p:graphicFrame><p:xfrm/><a:graphic><a:graphicData><a:tbl><a:tr><a:tc gridSpan="2"><a:txBody><a:bodyPr/>' +
			`${text("wide")}</a:txBody></a:tc><a:tc hMerge="1"/></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
		const chart =
			'<p:graphicFrame><p:xfrm/><a:graphic><a:graphicData><c:chart xmlns:c="c" r:id="chart"/></a:graphicData></a:graphic></p:graphicFrame>';
		const cache = (name: string, ...values: string[]) =>
			`<c:${name}><c:formatCode>0.0%</c:formatCode><c:pt idx="0"><c:v>${values[0]}</c:v></c:pt><c:pt idx="1"><c:v>${values[1]}</c:v></c:pt></c:${name}>`;
		const bytes = deck(
			[
				{ shapes: title + shape('<p:ph type="body" idx="1"/>', text("point")), notes: "Say hello" },
				{ shapes: table + chart, show: "0" },
			],
			{
				"ppt/charts/chart.xml":
					'<c:chartSpace xmlns:c="c"><c:chart><c:plotArea><c:barChart><c:ser><c:tx><c:v>Sales</c:v></c:tx>' +
					`<c:cat>${cache("strCache", "Jan", "Feb")}</c:cat><c:val>${cache("numCache", "0.3", "0.045")}</c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`,
			},
		);
		assert.equal(
			await markdown(bytes),
			"## Slide 1: Plan\n\n- point\n\nNotes:\n\n> Say hello\n\n## Slide 2 (hidden)\n\n| wide |  |\n| --- | --- |\n\n" +
				"**Chart**\n\n|  | Sales |\n| --- | --- |\n| Jan | 30.0% |\n| Feb | 4.5% |",
		);
		assert.match(await markdown(bytes, { from: 2, to: 9 }), /^## Slide 2 \(hidden\)/);
		await assert.rejects(readText(bytes, { from: 3 }), /has 2 slides, not 3/);
	});

	it("takes a shape's place, size and colours from its layout, master and theme, and a group's frame", () => {
		const grouped =
			'<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name=""/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1270000" y="0"/><a:ext cx="2540000" cy="2540000"/>' +
			`<a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="1270000"/></a:xfrm></p:grpSpPr>${shape(
				"",
				text("in"),
				'<a:xfrm><a:off x="127000" y="127000"/><a:ext cx="127000" cy="127000"/></a:xfrm><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill>',
			)}</p:grpSp>`;
		const opened = openDeck(openPackage(deck([{ shapes: title + grouped }])));
		assert.deepEqual([opened.width, opened.height, opened.count], [960, 540, 1]);
		const [first, second] = opened.slide(1).shapes;
		assert.deepEqual(first?.box, { x: 10, y: 20, width: 100, height: 50 });
		assert.ok(first?.content.kind === "text");
		assert.deepEqual(first.content.paragraphs, [
			{ kind: "paragraph", align: "center", runs: [{ text: "Plan", size: 44, color: "#112233" }] },
		]);
		assert.deepEqual(second?.box, { x: 120, y: 20, width: 20, height: 20 });
		assert.deepEqual(second?.fill, { kind: "color", color: "#223962" });
	});
});

describe("PDFs", () => {
	it("puts lines and columns back, by page, and says which pages hold no text", async () => {
		const bytes = pdf(
			[
				"1 0 0 1 72 700 Tm (Name) Tj 1 0 0 1 200 700 Tm (Cost) Tj 1 0 0 1 72 684 Tm (Pen) Tj 1 0 0 1 72 600 Tm (End) Tj",
				"",
			],
			"/Title (Prices) /CreationDate (D:20260102030405Z)",
			{ name: "buyer", value: "Ana" },
		);
		assert.deepEqual(await readText(bytes, {}), {
			markdown: "## Page 1\n\nName\tCost\nPen\n\nEnd",
			part: 1,
			parts: 1,
			note: "No text on page 2: probably scanned or drawn, so it needs OCR.",
		});
		assert.deepEqual(await inspect(bytes), {
			format: "pdf",
			title: "Prices",
			created: "2026-01-02T03:04:05Z",
			pages: 2,
			outline: [],
			form: [{ name: "buyer", value: "Ana" }],
		});
	});
});

describe("files that can't be read", () => {
	const encoded = (name: string) => [...name].flatMap((char) => [char.charCodeAt(0), 0]);
	const cases: readonly (readonly [string, Uint8Array, RegExp])[] = [
		["an old binary file", Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0, 0), /old binary format/],
		[
			"an encrypted one",
			Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, ...encoded("EncryptedPackage")),
			/protected by a password/,
		],
		["another file", new TextEncoder().encode("hello"), /no DOCX, XLSX, PPTX or PDF/],
		["an empty one", new Uint8Array(), /no DOCX, XLSX, PPTX or PDF/],
		["another ZIP", office("a.xml", { "a.xml": "<other/>" }), /no DOCX, XLSX or PPTX/],
		["a cut one", word(paragraph("x")).slice(0, 60), /damaged/],
		["broken XML", office("a.xml", { "a.xml": "<document><p>" }), /damaged/],
		["a cut PDF", new TextEncoder().encode("%PDF-1.7\n"), /damaged/],
	];
	for (const [name, bytes, reason] of cases)
		it(`refuses ${name} with the reason`, async () => {
			await assert.rejects(inspect(bytes), reason);
			await assert.rejects(readText(bytes, {}), reason);
		});
});

it("cuts a long text at lines, losing nothing, and refuses a part it hasn't", async () => {
	const long = Array.from({ length: 5_000 }, (_, at) => `line ${at}`).join("\n");
	const parts = partsOf(long, PART_CHARACTERS);
	assert.equal(parts.join("\n"), long);
	assert.ok(parts.every((part) => part.length <= PART_CHARACTERS));
	assert.equal(partsOf("a🎉b", 2).join(""), "a🎉b");
	await assert.rejects(readText(word(paragraph("x")), { part: 2 }), /has 1 parts, not 2/);
});
