// What the writing tools make, read back by the plugin's own readers.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect, readCells, readText } from "../extract.ts";
import { openPackage } from "../package-file.ts";
import { pictureFrom, picturesIn, writeDocument } from "../write-docx.ts";
import { type SheetToWrite, writeWorkbook } from "../write-xlsx.ts";
import { PNG } from "./fixtures.ts";

const NOW = new Date("2026-03-04T05:06:07Z");

describe("a written workbook", () => {
	const write = (...sheets: SheetToWrite[]) => writeWorkbook(sheets, {}, NOW);

	it("holds its values, formulas and dates in their formats, and what it says of itself", async () => {
		const { bytes, ranges } = writeWorkbook(
			[
				{
					name: "Sales & co",
					rows: [
						["Region", "Sum", "When", "Ok"],
						["<North>\nand \u0001more", 1200.5, { date: "2026-01-31T09:30" }, true],
						["=1+1", { formula: "=SUM(B2:B2)", value: 1200.5 }, { date: "1900-02-01" }, null],
						["007", { formula: 'TEXTJOIN(",",TRUE,A2:A3)&"SORT("' }, { value: 0.125, format: "0.0%" }],
					],
					columns: [{}, { format: "#,##0.00" }],
				},
				{ name: "Empty", rows: [] },
			],
			{ title: "Q&A", author: "Ann" },
			NOW,
		);
		assert.deepEqual(ranges, [
			{ name: "Sales & co", range: "A1:D4" },
			{ name: "Empty", range: null },
		]);
		assert.deepEqual(await inspect(bytes), {
			format: "xlsx",
			title: "Q&A",
			author: "Ann",
			created: "2026-03-04T05:06:07Z",
			modified: "2026-03-04T05:06:07Z",
			sheets: [
				{ name: "Sales & co", hidden: false, range: "A1:D4", formulas: 2 },
				{ name: "Empty", hidden: false, range: null, formulas: 0 },
			],
		});
		const { rows, formulas } = await readCells(bytes, {});
		assert.deepEqual(rows, [
			["Region", "Sum", "When", "Ok"],
			["<North>\nand more", 1200.5, "2026-01-31T09:30:00", true],
			["=1+1", 1200.5, "1900-02-01", null],
			["007", null, 0.125, null],
		]);
		assert.deepEqual(formulas, [
			{ cell: "B3", formula: "SUM(B2:B2)" },
			{ cell: "B4", formula: 'TEXTJOIN(",",TRUE,A2:A3)&"SORT("' },
		]);
		const sheet = openPackage(bytes).text("xl/worksheets/sheet1.xml") ?? "";
		assert.match(sheet, /_xlfn\.TEXTJOIN\(/);
		assert.match(sheet, /state="frozen"/);
		assert.match(sheet, /<autoFilter ref="A1:D4"\/>/);
		assert.match((await readText(bytes, {})).markdown, /1,200\.50 \| 2026-01-31 09:30 \| TRUE/);
	});

	it("stores the names a LET or a LAMBDA gives as Excel does", async () => {
		const formulas = [
			"LET(x,A1*2,rate,0.5,x*rate+MAX(x,1))",
			'LET(f,LAMBDA(n,n&" x"),f(2))',
			"SUM(LET(x,1,x),'x'!B1)",
		];
		const { bytes } = writeWorkbook([{ name: "S", rows: formulas.map((formula) => [{ formula }]) }], {}, NOW);
		const sheet = openPackage(bytes).text("xl/worksheets/sheet1.xml") ?? "";
		const stored = [...sheet.matchAll(/<f>(.*?)<\/f>/g)].map(([, formula]) => formula?.replaceAll("&quot;", '"'));
		assert.deepEqual(stored, [
			"_xlfn.LET(_xlpm.x,A1*2,_xlpm.rate,0.5,_xlpm.x*_xlpm.rate+MAX(_xlpm.x,1))",
			'_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n&amp;" x"),_xlpm.f(2))',
			"SUM(_xlfn.LET(_xlpm.x,1,_xlpm.x),'x'!B1)",
		]);
		const read = (await readCells(bytes, {})).formulas.map(({ formula }) => formula);
		assert.deepEqual(read, formulas);
	});

	it("is refused, with the reason, where Excel wouldn't open it", () => {
		const cases: readonly (readonly [SheetToWrite[], RegExp])[] = [
			[[], /needs a sheet/],
			[[{ name: "a/b", rows: [] }], /no sheet name/],
			[
				[
					{ name: "A", rows: [] },
					{ name: "a", rows: [] },
				],
				/two sheets/,
			],
			[[{ name: "A", rows: [[{ value: 1, date: "2026-01-01" }]] }], /A1 has a `date` beside/],
			[[{ name: "A", rows: [["x", { date: "31.01.2026" }]] }], /B1: .* no ISO date/],
			[[{ name: "A", rows: [[{ date: "2026-02-30" }]] }], /no ISO date/],
			[[{ name: "A", rows: [[{ date: "1899-01-01" }]] }], /no dates before 1900/],
			[[{ name: "A", rows: [["x".repeat(32_768)]] }], /32767 characters/],
		];
		for (const [sheets, reason] of cases) assert.throws(() => write(...sheets), reason);
	});
});

describe("a written document", () => {
	const write = (markdown: string) => writeDocument(markdown, {}, new Map(), NOW);

	it("reads back as the Markdown it was written from", async () => {
		const markdown = [
			"# Review",
			"Some **bold**, *slant*, ~~gone~~ and [a link](https://example.com/?a=1&b=2).",
			"## Lists",
			"1. one\n2. two\n   - inner\n3. three",
			"Then:",
			"- a bullet",
			"| **Region** | **Sum** |\n| --- | --- |\n| North \\| East | a<br>b |",
			"The end & <more>.",
		].join("\n\n");
		assert.equal((await readText(write(markdown), {})).markdown, markdown);
	});

	it("starts each list at its own number, and holds code as it is", async () => {
		const read = async (markdown: string) => (await readText(write(markdown), {})).markdown;
		assert.equal(await read("1. a\n\ntext\n\n5. b\n6. c"), "1. a\n\ntext\n\n5. b\n6. c");
		assert.equal(await read("```\nif (a < b)\n  c;\n```"), "if (a < b)\n\n  c;");
		assert.equal(await read("- [x] done\n- [ ] open"), "- ☒ done\n- ☐ open");
	});

	it("takes no script as a link, and no HTML as anything but text", async () => {
		const { markdown } = await readText(
			write("[bad](javascript:alert) <b>x</b> <!-- hidden -->\n\n<!-- gone -->"),
			{},
		);
		assert.equal(markdown, "bad <b>x</b> <!-- hidden -->");
		assert.doesNotMatch(
			openPackage(write("[bad](javascript:alert)")).text("word/_rels/document.xml.rels") ?? "",
			/javascript/,
		);
	});

	it("puts in the pictures it is given, and says the others in words", async () => {
		const markdown = "![A dot](dot.png) ![Gone](no.png)\n\n![Again](dot.png)";
		assert.deepEqual(picturesIn(markdown), ["dot.png", "no.png"]);
		const picture = pictureFrom(new Uint8Array(PNG));
		assert.deepEqual([picture?.format, picture?.width, picture?.height], ["png", 1, 1]);
		assert.equal(pictureFrom(new Uint8Array(40)), undefined);
		const bytes = writeDocument(markdown, {}, new Map([["dot.png", picture!]]), NOW);
		const inspected = await inspect(bytes);
		assert.ok(inspected.format === "docx");
		assert.equal(inspected.pictures, 2);
		assert.equal((await readText(bytes, {})).markdown, "[picture: A dot] [picture: Gone]\n\n[picture: Again]");
		assert.deepEqual(Buffer.from(openPackage(bytes).bytes("word/media/image1.png") ?? []), PNG);
		assert.equal(openPackage(bytes).has("word/media/image2.png"), false);
	});
});
