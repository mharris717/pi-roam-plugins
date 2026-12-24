import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { columnName, rangeOf } from "../cells.ts";
import { stackedValues, ticksFrom } from "../chart-scale.ts";
import { inspect, PART_CHARACTERS, readCells, readText } from "../extract.ts";
import { partsOf } from "../markdown.ts";
import { openOpenSheet } from "../ods.ts";
import { openPackage } from "../package-file.ts";
import { openDeck } from "../pptx.ts";
import { filteredRows, hasHead, type Sorting, sortedRows } from "../table-order.ts";
import { shifted } from "../xlsx.ts";
import {
	CHART_FRAME,
	chartPart,
	deck,
	office,
	openSheet,
	paragraph,
	pdf,
	relations,
	series,
	shape,
	text,
	word,
	wordPart,
	workbook,
} from "./fixtures.ts";

const markdown = async (bytes: Uint8Array, options = {}) => (await readText(bytes, options)).markdown;

describe("Word documents", () => {
	it("draws a bullet for a symbol no text has", async () => {
		const symbol = (char: string) => `<w:p><w:r><w:sym w:font="Wingdings" w:char="${char}"/></w:r></w:p>`;
		assert.equal(await markdown(word(symbol("110000") + symbol("F0B7") + symbol("41"))), "•\n\n•\n\nA");
	});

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

	it("looks through no more sheets at once than a session can wait for, and names the others", async () => {
		const wide = (name: string) => ({
			name,
			xml: `<sheetData>${row('<c r="A1"><v>1</v></c>')}</sheetData>${" ".repeat(60 * 1024 * 1024)}`,
		});
		const bytes = workbook([wide("One"), wide("Two"), wide("Three")]);
		const outline = await inspect(bytes);
		assert.ok(outline.format === "xlsx");
		assert.deepEqual(outline.sheets, [
			{ name: "One", hidden: false, range: "A1", formulas: 0 },
			{ name: "Two", hidden: false },
			{ name: "Three", hidden: false },
		]);
		assert.match((await readText(bytes, {})).note ?? "", /left out: Two, Three\. Read each by `sheet`/);
		assert.match((await readText(bytes, { sheet: "Three" })).markdown, /## Three/);
	});

	it("ends between two sheets when its call is over", async () => {
		const bytes = workbook(["One", "Two"].map((name) => ({ name, xml: "<sheetData/>" })));
		await assert.rejects(inspect(bytes, "", AbortSignal.abort(new Error("over"))), /over/);
	});

	it("names columns and ranges, and shifts formulas outside texts and names", () => {
		assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ["A", "Z", "AA", "ZZ", "AAA"]);
		assert.deepEqual(rangeOf("C3:A1"), { top: 0, left: 0, bottom: 2, right: 2 });
		assert.equal(rangeOf("A0"), undefined);
		assert.equal(shifted("LOG10(A1)+'A1 x'!B$2+$C3", 1, 1), "LOG10(B2)+'A1 x'!C$2+$C4");
	});
});

describe("OpenDocument spreadsheets", () => {
	it("reads values with the text they show, formulas as Excel writes them, repeats, merges and hidden sheets", async () => {
		const cell = (type: string, value: string, shown: string, more = "") =>
			`<table:table-cell office:value-type="${type}" ${value} ${more}><text:p>${shown}</text:p></table:table-cell>`;
		const rows =
			`<table:table-column table:style-name="wide"/><table:table-row>${cell("string", "", "Name")}` +
			`<table:table-cell table:number-columns-repeated="2"/>${cell("percentage", 'office:value="0.25"', "25%")}</table:table-row>` +
			'<table:table-row table:number-rows-repeated="3"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>' +
			`<table:table-row table:number-rows-repeated="2">${cell("float", 'office:value="7"', "7.00", 'table:number-columns-repeated="2"')}</table:table-row>` +
			`<table:table-row>${cell("date", 'office:date-value="2026-01-31"', "31 Jan", 'table:number-columns-spanned="2"')}<table:covered-table-cell/>` +
			`${cell("time", 'office:time-value="PT09H30M00S"', "09:30")}${cell("boolean", 'office:boolean-value="true"', "TRUE")}` +
			`${cell("float", 'office:value="14"', "14", 'table:formula="of:=SUM([.A5:.A6])+[$Costs.B2]&amp;&quot;[.A1]&quot;"')}` +
			'<table:table-cell office:value-type="string"><office:annotation><text:p>a comment</text:p></office:annotation><text:p>a<text:s text:c="2"/>b</text:p><text:p>c</text:p></table:table-cell></table:table-row>';
		const bytes = openSheet(
			`<table:table table:name="One">${rows}</table:table><table:table table:name="Two" table:style-name="off"/>`,
			'<style:style style:name="wide"><style:table-column-properties style:column-width="5cm"/></style:style>' +
				'<style:style style:name="off"><style:table-properties table:display="false"/></style:style>',
			{ "meta.xml": "<m><meta><title>Costs</title><initial-creator>Ann</initial-creator></meta></m>" },
		);
		assert.deepEqual(await inspect(bytes), {
			format: "ods",
			title: "Costs",
			author: "Ann",
			sheets: [
				{ name: "One", hidden: false, range: "A1:F7", formulas: 1 },
				{ name: "Two", hidden: true, range: null, formulas: 0 },
			],
		});
		const { rows: values, formulas } = await readCells(bytes, {});
		assert.deepEqual(values[0], ["Name", null, null, 0.25, null, null]);
		assert.deepEqual(values.slice(4, 6), [
			[7, 7, null, null, null, null],
			[7, 7, null, null, null, null],
		]);
		assert.deepEqual(values[6], ["2026-01-31", null, "09:30:00", true, 14, "a  b\nc"]);
		assert.deepEqual(formulas, [{ cell: "E7", formula: 'SUM(A5:A6)+Costs!B2&"[.A1]"' }]);
		assert.match(await markdown(bytes, { sheet: "one" }), /\| 1 \| Name \| {2}\| {2}\| 25% \|/);
		const window = openOpenSheet(openPackage(bytes));
		const { merges, widths } = window.read(window.sheets[0]!);
		assert.deepEqual(merges, [{ top: 6, left: 0, bottom: 6, right: 1 }]);
		assert.equal(Math.round(widths.get(0) ?? 0), 27);
	});
});

describe("tables as text", () => {
	const cells = async (text: string | Uint8Array, name = "t.csv") =>
		(await readCells(typeof text === "string" ? new TextEncoder().encode(text) : text, {}, name)).rows;

	it("finds the separator, and reads quotes, line ends and encodings", async () => {
		assert.deepEqual(await cells('a,b\r\n1,"x, ""y""\nz"\r\n\r\n2,'), [
			["a", "b"],
			[1, 'x, "y"\nz'],
			[2, null],
		]);
		assert.deepEqual(await cells("a;b\n1,5;2\n2,5;3"), [
			["a", "b"],
			["1,5", 2],
			["2,5", 3],
		]);
		assert.deepEqual(await cells("\uFEFFa\tb\n1\t2", "t.TSV"), [
			["a", "b"],
			[1, 2],
		]);
		assert.deepEqual(await cells("sep=|\na|b\n1|2"), [
			["a", "b"],
			[1, 2],
		]);
		assert.deepEqual(await cells(Uint8Array.of(0xe9, 44, 98)), [["é", "b"]]);
	});

	it("keeps codes and long ids as they are written", async () => {
		assert.deepEqual(await cells("007,12345678901234567890,-2.5e3,1.50"), [
			["007", "12345678901234567890", -2500, 1.5],
		]);
	});

	it("is a workbook of one sheet to the tools, and nothing without its name", async () => {
		const bytes = new TextEncoder().encode("a,b\n1,2");
		assert.deepEqual(await inspect(bytes, "/x/prices.csv"), {
			format: "csv",
			sheets: [{ name: "prices", hidden: false, range: "A1:B2", formulas: 0 }],
		});
		assert.match((await readText(bytes, {}, "prices.csv")).markdown, /^## prices\n\nA1:B2/);
		await assert.rejects(readText(bytes, {}, "prices"), /the file is no/);
		await assert.rejects(readText(Uint8Array.of(1, 0, 2), {}, "x.csv"), /no text/);
	});
});

describe("the rows of a table's grid", () => {
	const rows = [
		["b", "10"],
		["a", "$9.50"],
		["", ""],
		["C", "(1,200)"],
		["a", "n/a"],
	].map((cells, at) => ({ at, cells }));
	const order = (sorting?: Sorting) => sortedRows(rows, sorting).map(({ at }) => at);
	const kept = (search: string, ...filters: [number, string][]) =>
		filteredRows(rows, search, new Map(filters)).map(({ at }) => at);

	it("sort by size and by the alphabet, empty cells last either way", () => {
		assert.deepEqual(order(), [0, 1, 2, 3, 4]);
		assert.deepEqual(order({ column: 0, down: false }), [1, 4, 0, 3, 2]);
		assert.deepEqual(order({ column: 1, down: false }), [3, 1, 0, 4, 2]);
		assert.deepEqual(order({ column: 1, down: true }), [4, 0, 1, 3, 2]);
	});

	it("filter by what any cell or a column's holds, and by comparing", () => {
		assert.deepEqual(kept("A"), [1, 4]);
		assert.deepEqual(kept("", [1, ">=9.5"]), [0, 1]);
		assert.deepEqual(kept("", [1, "<0"]), [3]);
		assert.deepEqual(kept("", [0, "=c"]), [3]);
		assert.deepEqual(kept("", [0, "!=a"], [1, "1"]), [0, 3]);
		assert.deepEqual(kept("", [1, ">"]), [0, 1, 2, 3, 4]);
	});

	it("know a head of names from a first row of values", () => {
		assert.equal(
			hasHead([
				["Name", "Cost"],
				["Pen", "2"],
			]),
			true,
		);
		assert.equal(
			hasHead([
				["Pen", "2"],
				["Ink", "3"],
			]),
			false,
		);
		assert.equal(
			hasHead([
				["a", "a"],
				["b", "c"],
			]),
			false,
		);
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

describe("charts", () => {
	const drawn = (plot: string) => {
		const file = openPackage(deck([{ shapes: CHART_FRAME }], { "ppt/charts/chart.xml": chartPart(plot, "Sales") }));
		const [shape] = openDeck(file).slide(1).shapes;
		assert.ok(shape?.content.kind === "table");
		assert.equal(shape.content.table.caption, "Chart: Sales");
		return shape.content.table.chart;
	};
	const two = series(0, "A", ["x", "y"], [1, 3]) + series(1, "B", ["x", "y"], [2, -1]);

	it("reads one with very many values, and leaves a damaged one out of its deck", async () => {
		const values = Array.from({ length: 2_500 }, (_, at) => at);
		const names = values.map(String);
		const plot = `<c:lineChart>${Array.from({ length: 60 }, (_, at) => series(at, `S${at}`, names, values)).join("")}</c:lineChart>`;
		const slides = [{ shapes: CHART_FRAME + shape("body", text("Still here")) }];
		const large = await markdown(deck(slides, { "ppt/charts/chart.xml": chartPart(plot) }));
		assert.match(large, /S59/);
		assert.match(await markdown(deck(slides, { "ppt/charts/chart.xml": "<c:chartSpace" })), /Still here/);
	});

	it("are read as what they draw, in the theme's colours", () => {
		const chart = drawn(
			`<c:barChart><c:barDir val="bar"/><c:grouping val="stacked"/>${two}</c:barChart><c:valAx><c:scaling><c:max val="9"/></c:scaling></c:valAx>`,
		);
		assert.equal(chart?.lying, true);
		assert.equal(chart.stacked, "sum");
		assert.equal(chart.max, 9);
		assert.deepEqual(chart.categories, ["x", "y"]);
		assert.deepEqual(chart.series[0], { form: "bar", color: "#4472c4", values: [1, 3], name: "A" });
		assert.deepEqual(stackedValues(chart), [
			[
				{ from: 0, to: 1 },
				{ from: 0, to: 3 },
			],
			[
				{ from: 1, to: 3 },
				{ from: 0, to: -1 },
			],
		]);
	});

	it("stay a table where their form isn't drawn", () => {
		assert.equal(drawn(`<c:radarChart>${two}</c:radarChart>`), undefined);
		assert.equal(drawn(`<c:barChart>${two}</c:barChart><c:valAx/><c:valAx/>`), undefined);
	});

	it("have an axis a person reads", () => {
		assert.deepEqual(ticksFrom(0, 8.2), [0, 2, 4, 6, 8, 10]);
		assert.deepEqual(ticksFrom(-3, 4), [-4, -2, 0, 2, 4]);
		assert.deepEqual(ticksFrom(0, 0.3), [0, 0.1, 0.2, 0.3]);
		assert.deepEqual(ticksFrom(0, 90, 0, 100), [0, 20, 40, 60, 80, 100]);
		assert.equal(ticksFrom(0, 0).length > 1, true);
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
		["another file", new TextEncoder().encode("hello"), /no DOCX, XLSX, PPTX, ODS or PDF/],
		["an empty one", new Uint8Array(), /no DOCX, XLSX, PPTX, ODS or PDF/],
		["another ZIP", office("a.xml", { "a.xml": "<other/>" }), /no DOCX, XLSX or PPTX/],
		["a cut one", word(paragraph("x")).slice(0, 60), /damaged/],
		["broken XML", office("a.xml", { "a.xml": "<document><p>" }), /damaged/],
		[
			"an OpenDocument text",
			openSheet("", "", { mimetype: "application/vnd.oasis.opendocument.text" }),
			/only spreadsheets \(\.ods\)/,
		],
		[
			"an encrypted OpenDocument spreadsheet",
			openSheet("", "", { "META-INF/manifest.xml": "<manifest><encryption-data/></manifest>" }),
			/protected by a password/,
		],
		["one that would fill the memory", word("<w:p/>".repeat(1_600_000)), /too many elements/],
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
