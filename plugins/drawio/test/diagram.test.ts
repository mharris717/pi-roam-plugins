import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect, validate } from "../check.ts";
import { DiagramError, readDiagram, same, withDiagram, writeDiagram } from "../diagram.ts";
import { frameAddress } from "../editor-address.ts";
import { placeOf } from "../file-port.ts";
import { mergeDiagrams } from "../merge.ts";
import { parseXml, writeXml, XmlError } from "../xml.ts";
import { connector, data, file, model, packed, shape, svg } from "./diagrams.ts";

const read = async (text: string) => (await readDiagram(text))!.root;

describe("XML", () => {
	it("reads what it writes, entities and line breaks in values included", () => {
		const text =
			'<a x="1 &lt; 2 &amp; &quot;3&quot;&#10;4"><b/><!-- c --><c>t &gt; u</c><d><![CDATA[<raw>]]></d></a>';
		const root = parseXml(`<?xml version="1.0"?>\n<!DOCTYPE a>\n${text}`);
		assert.equal(root.attributes.get("x"), '1 < 2 & "3"\n4');
		assert.deepEqual(
			root.children.map(({ name, text: own, line }) => [name, own, line]),
			[
				["b", "", 3],
				["c", "t > u", 3],
				["d", "<raw>", 3],
			],
		);
		const again = parseXml(writeXml(root));
		assert.equal(writeXml(again), writeXml(root));
		assert.equal(again.attributes.get("x"), root.attributes.get("x"));
	});

	for (const [what, text, line, reason] of [
		["an unclosed element", "<a>\n<b>\n</a>", 3, /<\/a> closes <b> opened on line 2/],
		["a document cut short", "<a>\n<b/>", 2, /never closed/],
		["a plain ampersand", '<a>\n<b v="R & D"/></a>', 2, /&amp;/],
		["an unquoted value", "<a v=1/>", 1, /not quoted/],
		["a value written twice", '<a v="1" v="2"/>', 1, /twice/],
		["a second document element", "<a/>\n<b/>", 2, /More than one/],
		["an entity declaration", '<!DOCTYPE a [<!ENTITY x "y">]><a/>', 1, /DOCTYPE/],
		["nothing", "  ", 1, /no document element/],
	] as const)
		it(`says where ${what} breaks`, () => {
			assert.throws(
				() => parseXml(text),
				(error) => error instanceof XmlError && error.line === line && reason.test(error.message),
			);
		});
});

describe("diagram files", () => {
	it("reads plain, bare, compressed and SVG-held diagrams alike", async () => {
		const plain = await read(file(shape("a", "A")));
		const bare = await read(model(shape("a", "A")));
		assert.ok(same(plain.children[0]!.children[0]!, bare.children[0]!.children[0]!));
		const compressed = `<mxfile compressed="true"><diagram id="p1" name="Page-1">${packed(model(shape("a", "A")))}</diagram></mxfile>`;
		assert.ok(same(plain, await read(compressed)));
		const held = await readDiagram(svg(file(shape("a", "A"))));
		assert.equal(held?.kind, "svg");
		assert.ok(same(plain, held.root));
		assert.ok(same(plain, await read(svg(compressed))));
	});

	it("takes an empty file as a blank diagram and an SVG without one as none", async () => {
		assert.ok(same(await read(""), await read(model())));
		assert.equal(await readDiagram('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'), undefined);
	});

	it("makes an empty SVG file one that holds the diagram", async () => {
		const blank = await readDiagram("", "svg");
		assert.equal(blank?.kind, "svg");
		const root = await read(file(shape("a", "A")));
		const again = await readDiagram(withDiagram("", root));
		assert.equal(again?.kind, "svg");
		assert.ok(same(root, again.root));
	});

	it("refuses what is no diagram and damaged data", async () => {
		await assert.rejects(readDiagram("<html></html>"), DiagramError);
		await assert.rejects(readDiagram("<mxfile><diagram>not*base64</diagram></mxfile>"), /damaged/);
	});

	it("names pages without an id the same at every read, never by a taken id", async () => {
		const text = `<mxfile><diagram>${model()}</diagram><diagram id="page-1">${model()}</diagram></mxfile>`;
		const ids = (await read(text)).children.map((page) => page.attributes.get("id"));
		assert.equal(new Set(ids).size, 2);
		assert.deepEqual(
			ids,
			(await read(text)).children.map((page) => page.attributes.get("id")),
		);
	});

	it("puts a diagram into an SVG and leaves its picture", async () => {
		const root = await read(file(shape("a", "R &amp; D &quot;x&quot;")));
		const text = withDiagram(svg(file(), '<path d="M0 0"/>'), root);
		assert.match(text, /<path d="M0 0"\/>/);
		assert.ok(same(root, await read(text)));
	});

	it("counts no change where only the saving program or the scroll position differ", async () => {
		const was = await read(file(shape("a", "A")));
		const noted = file(shape("a", "A"))
			.replace("<mxfile>", '<mxfile host="x" modified="now">')
			.replace("<mxGraphModel>", '<mxGraphModel dx="5" dy="6">')
			.replace('x="0"', 'x="0.0"');
		assert.ok(same(was, await read(noted)));
		assert.ok(!same(was, await read(file(shape("a", "B")))));
	});

	it("counts a text that only looks like the same number as a change", async () => {
		const service = (label: string, version: string) => file(data("a", label, `version="${version}"`));
		assert.ok(!same(await read(service("7", "1")), await read(service("7", "1.0"))));
		assert.ok(!same(await read(service("7", "1")), await read(service("007", "1"))));
	});
});

describe("merging", () => {
	const merge = async (base: string, ours: string, theirs: string) =>
		writeDiagram(mergeDiagrams(await read(base), await read(ours), await read(theirs)));
	const base = file(shape("a", "A"), shape("b", "B"));

	it("keeps both sides' work, in one cell too", async () => {
		const text = await merge(
			base,
			file(shape("a", "A", 50), shape("b", "B"), shape("mine", "Mine")),
			file(shape("a", "Renamed"), shape("b", "B"), shape("theirs", "Theirs")),
		);
		assert.match(text, /value="Renamed"[\s\S]*?x="50"/);
		assert.match(text, /id="mine"/);
		assert.match(text, /id="theirs"/);
	});

	it("lets the person win where both set the same attribute", async () => {
		const text = await merge(
			base,
			file(shape("a", "Mine"), shape("b", "B")),
			file(shape("a", "Theirs"), shape("b", "B")),
		);
		assert.match(text, /value="Mine"/);
		assert.doesNotMatch(text, /value="Theirs"/);
	});

	it("keeps a shape's data from one side and its move from the other", async () => {
		const withData = file(data("a", "A", 'owner="x"'), shape("b", "B"));
		const moved = file(shape("a", "A", 400), shape("b", "B"));
		const both = await read(file(data("a", "A", 'owner="x"', 400), shape("b", "B")));
		for (const [ours, theirs] of [
			[withData, moved],
			[moved, withData],
		] as const) {
			const text = await merge(base, ours, theirs);
			assert.ok(same(both, await read(text)), text);
			assert.deepEqual((await validate(text)).findings, []);
		}
	});

	it("takes a shape's data away with the other side's move kept", async () => {
		const was = file(data("a", "A", 'owner="x"'));
		const text = await merge(was, file(shape("a", "A")), file(data("a", "A", 'owner="x"', 400)));
		assert.ok(same(await read(file(shape("a", "A", 400))), await read(text)), text);
	});

	it("takes a deletion, unless the other side changed the cell", async () => {
		assert.doesNotMatch(await merge(base, file(shape("a", "A")), base), /id="b"/);
		assert.doesNotMatch(await merge(base, base, file(shape("a", "A"))), /id="b"/);
		assert.match(await merge(base, file(shape("a", "A")), file(shape("a", "A"), shape("b", "New"))), /value="New"/);
	});

	it("brings back the group a kept cell sits in", async () => {
		const grouped = file(shape("g", "Group"), shape("in", "In").replace('parent="1"', 'parent="g"'));
		const changed = file(shape("g", "Group"), shape("in", "Changed").replace('parent="1"', 'parent="g"'));
		const text = await merge(grouped, file(), changed);
		assert.match(text, /id="g"/);
		assert.match(text, /value="Changed"/);
	});

	it("keeps a drawing order one side changed, with the other's new cells", async () => {
		const text = await merge(
			base,
			file(shape("b", "B"), shape("a", "A")),
			file(shape("a", "A"), shape("b", "B"), shape("c", "C")),
		);
		assert.deepEqual(
			[...text.matchAll(/id="([abc])"/g)].map(([, id]) => id),
			["b", "c", "a"].sort(byPlace(text)),
		);
		assert.ok(text.indexOf('id="b"') < text.indexOf('id="a"'));
	});

	it("leaves the file's own spelling of what nobody changed", async () => {
		const theirs = file(
			'<mxCell vertex="1" id="z" parent="1" value="Z"><mxGeometry as="geometry" width="1" height="1"/></mxCell>',
			shape("a", "A"),
		);
		const shown = file(
			'<mxCell id="z" parent="1" value="Z" vertex="1"><mxGeometry height="1" width="1" as="geometry"/></mxCell>',
			shape("a", "A"),
		);
		const text = await merge(shown, shown.replace('x="0"', 'x="9"'), theirs);
		assert.match(text, /<mxCell vertex="1" id="z" parent="1" value="Z">/);
		assert.match(text, /x="9"/);
	});
});

function byPlace(text: string) {
	return (a: string, b: string) => text.indexOf(`id="${a}"`) - text.indexOf(`id="${b}"`);
}

describe("validate", () => {
	it("passes a sound diagram and counts it", async () => {
		assert.deepEqual(await validate(file(shape("a", "A"), shape("b", "B"), connector("e", "a", "b"))), {
			valid: true,
			pages: 1,
			shapes: 2,
			connectors: 1,
			findings: [],
			more: 0,
		});
	});

	for (const [what, text, message, cell] of [
		[
			"a missing connector end",
			file(shape("a", "A"), connector("e", "a", "nope")),
			/target "nope" is not on the page/,
			"e",
		],
		["an id used twice", file(shape("a", "A"), shape("a", "B")), /Two cells have the id "a"/, "a"],
		[
			"a lost parent",
			file(shape("a", "A").replace('parent="1"', 'parent="x"')),
			/parent "x" is not on the page/,
			"a",
		],
		[
			"a shape on the root cell",
			file(shape("a", "A").replace('parent="1"', 'parent="0"')),
			/a shape's is a layer/,
			"a",
		],
		["a shape without a place", file('<mxCell id="a" vertex="1" parent="1" />'), /needs an <mxGeometry/, "a"],
		[
			"a size that is no number",
			file(shape("a", "A").replace('width="120"', 'width="wide"')),
			/width "wide" is no number/,
			"a",
		],
		["both kinds at once", file(shape("a", "A", 0, 0, ' edge="1"')), /both vertex/, "a"],
		["an object around nothing", file('<object id="o" label="O" />'), /neither an <mxCell>/, "o"],
	] as const)
		it(`finds ${what}`, async () => {
			const verdict = await validate(text);
			assert.equal(verdict.valid, false);
			const found = verdict.findings.find((each) => message.test(each.message));
			assert.equal(found?.cell, cell, JSON.stringify(verdict.findings));
		});

	it("finds cells that sit inside each other", async () => {
		const text = file(
			shape("a", "A").replace('parent="1"', 'parent="b"'),
			shape("b", "B").replace('parent="1"', 'parent="a"'),
			shape("c", "C").replace('parent="1"', 'parent="a"'),
		);
		const found = (await validate(text)).findings.filter(({ message }) => /circle/.test(message));
		assert.deepEqual(
			found.map(({ cell }) => cell),
			["a", "b"],
		);
	});

	it("only warns of what draws otherwise than meant", async () => {
		const loose = '<mxCell id="e" edge="1" parent="1"><mxGeometry relative="1" as="geometry" /></mxCell>';
		const verdict = await validate(file(loose, shape("a", "A").replace('height="60"', 'height="0"')));
		assert.equal(verdict.valid, true);
		assert.deepEqual(
			verdict.findings.map(({ level, cell }) => `${level} ${cell}`),
			["warning e", "warning e", "warning a"],
		);
	});

	it("answers broken XML, no diagram and no pages as findings, with the line", async () => {
		assert.deepEqual(
			(await validate("<mxfile>\n<diagram>")).findings.map(({ line }) => line),
			[2],
		);
		assert.match((await validate("<svg/>")).findings[0]!.message, /holds no diagram/);
		assert.match((await validate("<mxfile/>")).findings[0]!.message, /no <diagram> page/);
		assert.match(
			(await validate("<mxfile><diagram><mxGraphModel/></diagram></mxfile>")).findings[0]!.message,
			/one <root>/,
		);
	});

	it("bounds what it lists", async () => {
		const verdict = await validate(file(...Array.from({ length: 150 }, (_, at) => connector(`e${at}`, "x", "1"))));
		assert.equal(verdict.findings.length, 100);
		assert.equal(verdict.more, 50);
	});
});

describe("inspect", () => {
	it("outlines pages, layers, shapes and connectors, labels as plain words", async () => {
		const wrapped =
			'<object id="o" label="&lt;b&gt;Big&lt;/b&gt;&lt;br&gt;DB"><mxCell vertex="1" parent="1"><mxGeometry x="5" y="6" width="7" height="8" as="geometry"/></mxCell></object>';
		const [page] = await inspect(file(shape("a", "A", 1, 2), wrapped, connector("e", "a", "o")));
		assert.deepEqual(page!.layers, [{ id: "1", name: "" }]);
		assert.deepEqual(
			page!.shapes.map(({ id, label, x, y, width, height }) => [id, label, x, y, width, height]),
			[
				["a", "A", 1, 2, 120, 60],
				["o", "Big DB", 5, 6, 7, 8],
			],
		);
		assert.deepEqual(page!.connectors, [{ id: "e", label: "", source: "a", target: "o" }]);
	});

	it("says an empty text holds no diagram", async () => {
		const { valid, findings } = await validate(" \n");
		assert.equal(valid, false);
		assert.match(findings[0]!.message, /empty/);
		await assert.rejects(inspect(""), /empty/);
	});

	it("bounds a page's cells", async () => {
		const [page] = await inspect(file(...Array.from({ length: 510 }, (_, at) => shape(`s${at}`, "S"))));
		assert.equal(page!.shapes.length, 500);
		assert.equal(page!.more, 10);
	});
});

describe("addresses", () => {
	it("asks for the editor, or its viewer where nothing may change", () => {
		const asked = (editable: boolean, locale?: string) =>
			new URL(frameAddress({ editable, narrow: false, dark: false, locale }), "http://box").searchParams;
		const edit = asked(true, "pt-BR");
		assert.deepEqual(
			["embed", "proto", "stealth", "chrome", "lang"].map((name) => edit.get(name)),
			["1", "json", "1", null, "pt-br"],
		);
		assert.deepEqual([asked(false).get("chrome"), asked(false).get("lang")], ["0", null]);
	});

	it("reads a file's place from its download address, and none from another", () => {
		const [w, m] = ["01a2a52f-3210-73bd-8010-6d3533c44215", "01a2a52f-3293-73bd-8010-6d80a37ac895"];
		assert.deepEqual(placeOf(`/x/pi.files/download/${w}/${m}/home/a.drawio?t=1`), { workspace: w, machine: m });
		for (const url of ["/elsewhere", `/x/pi.files/download/${w}`, "/x/pi.files/page/a/b/c"])
			assert.equal(placeOf(url), undefined);
	});
});
