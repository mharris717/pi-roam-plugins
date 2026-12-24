// The viewers of the File pane, each showing a file made here.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import type { FileViewer, ViewedFile, ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { waitFor } from "@testing-library/dom";
import { DECK_VIEWER } from "../deck-viewer.tsx";
import { DOCUMENT_VIEWER } from "../document-viewer.tsx";
import { FILE_MAX } from "../formats.ts";
import { SHEET_VIEWER } from "../sheet-viewer.tsx";
import { TABLE_VIEWER } from "../table-viewer.tsx";
import officeWeb from "../web.tsx";
import {
	CHART_FRAME,
	chartPart,
	deck,
	openSheet,
	PNG,
	paragraph,
	relations,
	series,
	shape,
	text,
	word,
	wordPart,
	workbook,
} from "./fixtures.ts";

/** The plugins the web facet contributes to, and theirs. */
const BUILT_INS = [
	"things",
	"chrome",
	"commands",
	"sign-in",
	"mentions",
	"sessions",
	"files",
	"harness",
	"transcript",
	"preferences",
];

let page: PageStandIns;
let statuses: ViewerStatus[];

beforeEach(async () => {
	statuses = [];
	page = await pageStandIns({ builtIns: BUILT_INS, facets: [{ name: "rcarmo.office", facet: officeWeb }] }, context);
});

afterEach(() => page.close(context));

/** Shows `bytes` in `viewer`, as the File pane does. */
function show({ component: Viewer }: FileViewer, bytes: Uint8Array, size = bytes.length): void {
	const file: ViewedFile = {
		name: "file",
		path: "/file",
		size,
		text: async () => undefined,
		url: async () => `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`,
		page: async () => "",
	};
	const onStatus = (status: ViewerStatus) => statuses.push(status);
	page.render(<Viewer file={file} onStatus={onStatus} />);
}

const one = (selector: string) => document.querySelector<HTMLElement>(selector);
const shown = () => waitFor(() => assert.deepEqual(statuses.at(-1), { kind: "shown" }));

it("shows a Word document with its headings, pictures, notes and comments", async () => {
	const picture = (part: string, words: string) =>
		'<w:p><w:r><w:drawing><wp:inline xmlns:wp="wp"><wp:extent cx="127000" cy="127000"/>' +
		`<wp:docPr id="1" name="" descr="${words}"/><a:graphic><a:graphicData><pic:pic xmlns:pic="pic"><pic:blipFill>` +
		`<a:blip r:embed="${part}"/></pic:blipFill></pic:pic></a:graphicData>` +
		"</a:graphic></wp:inline></w:drawing></w:r></w:p>";
	show(
		DOCUMENT_VIEWER,
		word(
			`${paragraph("Title", '<w:outlineLvl w:val="0"/>')}${picture("i", "A dot")}${picture("s", "A drawing")}<w:p><w:r><w:t>body</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>`,
			{
				"word/media/dot.png": PNG,
				"word/media/drawing.svg": '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>',
				"word/footnotes.xml": wordPart("footnotes", `<w:footnote w:id="2">${paragraph("a note")}</w:footnote>`),
				"word/comments.xml": wordPart(
					"comments",
					`<w:comment w:id="0" w:author="Ben">${paragraph("Check")}</w:comment>`,
				),
				"word/_rels/document.xml.rels": relations(
					["i", "image", "media/dot.png"],
					["s", "image", "media/drawing.svg"],
					["f", "footnotes", "footnotes.xml"],
					["c", "comments", "comments.xml"],
				),
			},
		),
	);
	await shown();
	assert.equal(one("[data-office-document] h1")?.textContent, "Title");
	await waitFor(() => assert.match(one("[data-office-document] img")?.getAttribute("src") ?? "", /^blob:/));
	assert.equal(one("[data-office-document] img")?.getAttribute("alt"), "A dot");
	// A drawing can hold scripts: its address isn't Pi Roam's, so one opened by itself reaches nothing.
	await waitFor(() => assert.match(one('img[alt="A drawing"]')?.getAttribute("src") ?? "", /^data:image\/svg\+xml/));
	assert.equal(one("[data-office-notes]")?.textContent, "a note");
	assert.match(one("[data-office-comments]")?.textContent ?? "", /Ben Check/);
	assert.deepEqual(page.errors, []);
});

it("shows a workbook's sheets, more of a long one when asked, and a formula in a cell's tooltip", async () => {
	const rows = Array.from({ length: 250 }, (_, at) => `<row r="${at + 1}"><c><f>ROW()</f><v>${at + 1}</v></c></row>`);
	show(
		SHEET_VIEWER,
		workbook([
			{ name: "Long", xml: `<sheetData>${rows.join("")}</sheetData>` },
			{ name: "Bare", xml: "<sheetData/>" },
		]),
	);
	await shown();
	const lines = () => document.querySelectorAll("[data-office-workbook] tbody tr").length;
	assert.equal(lines(), 200);
	assert.equal(one("tbody td")?.title, "=ROW()");
	await page.user.click(one("[data-office-more-rows]")!);
	assert.equal(lines(), 250);
	assert.equal(one("[data-office-more-rows]"), null);
	await page.user.click(one('[data-office-sheet="Bare"]')!);
	assert.match(one("[data-office-workbook]")?.textContent ?? "", /This sheet is empty/);
	assert.deepEqual(page.errors, []);
});

it("shows an OpenDocument spreadsheet as it shows Excel's", async () => {
	const cell =
		'<table:table-cell office:value-type="float" office:value="2.5" table:formula="of:=[.B1]*2"><text:p>2,50 €</text:p></table:table-cell>';
	show(
		SHEET_VIEWER,
		openSheet(`<table:table table:name="Kosten"><table:table-row>${cell}</table:table-row></table:table>`),
	);
	await shown();
	assert.equal(one("tbody td")?.textContent, "2,50 €");
	assert.equal(one("tbody td")?.title, "=B1*2");
	assert.deepEqual(page.errors, []);
});

it("sorts and filters a table, and puts it back as it is in the file", async () => {
	show(TABLE_VIEWER, new TextEncoder().encode("Item,Cost\nPen,10\nInk,9\nPaper,\nBook,1200"));
	await shown();
	const items = () =>
		[...document.querySelectorAll("[data-office-table] tbody td:nth-child(2)")].map((at) => at.textContent);
	const status = () => one('[data-office-table] [role="status"]')?.textContent;
	assert.deepEqual(items(), ["Pen", "Ink", "Paper", "Book"]);
	assert.equal(status(), "4 rows");
	const cost = one('[data-office-sort="1"]')!;
	assert.match(cost.textContent ?? "", /^Cost/);
	await page.user.click(cost);
	assert.deepEqual(items(), ["Ink", "Pen", "Book", "Paper"]);
	assert.equal(cost.closest("th")?.getAttribute("aria-sort"), "ascending");
	await page.user.click(cost);
	assert.deepEqual(items(), ["Book", "Pen", "Ink", "Paper"]);
	await page.user.type(one('[data-office-filter="1"]')!, ">=10");
	await waitFor(() => assert.deepEqual(items(), ["Book", "Pen"]));
	assert.equal(status(), "2 of 4 rows");
	await page.user.type(one("[data-office-search]")!, "zzz");
	await waitFor(() => assert.match(one("[data-office-table]")?.textContent ?? "", /No rows match/));
	await page.user.click(one("[data-office-reset]")!);
	await waitFor(() => assert.deepEqual(items(), ["Pen", "Ink", "Paper", "Book"]));
	await page.user.click(one("[data-office-headed]")!);
	assert.deepEqual(items()[0], "Item");
	assert.match(one('[data-office-sort="1"]')?.textContent ?? "", /^B/);
	assert.deepEqual(page.errors, []);
});

it("draws a chart with its marks, legend and values, and keeps its data for a screen reader", async (t) => {
	t.mock.getter(globalThis, "IntersectionObserver", () => undefined as never);
	const plot = `<c:barChart><c:barDir val="col"/>${series(0, "Plan", ["Jan", "Feb"], [3, 5])}${series(1, "Real", ["Jan", "Feb"], [2, 4])}</c:barChart>`;
	show(DECK_VIEWER, deck([{ shapes: CHART_FRAME }], { "ppt/charts/chart.xml": chartPart(plot, "Sales") }));
	await shown();
	await waitFor(() => assert.ok(one("[data-office-chart]")));
	const chart = one("[data-office-chart]")!;
	assert.equal(chart.getAttribute("aria-label"), "Chart: Sales");
	const tips = [...chart.querySelectorAll("rect title")].map(({ textContent }) => textContent);
	assert.deepEqual(tips, ["Jan\nPlan: 3", "Feb\nPlan: 5", "Jan\nReal: 2", "Feb\nReal: 4"]);
	assert.match(chart.textContent ?? "", /Sales.*Plan.*Real/s);
	assert.match(one(`[data-office-slide="1"] table`)?.textContent ?? "", /Plan.*Jan.*3/s);
	assert.deepEqual(page.errors, []);
});

it("makes nothing a document holds run, load from elsewhere or style the page", async () => {
	const body =
		`${paragraph("&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(1)&lt;/script&gt;")}` +
		'<w:p><w:hyperlink r:id="bad"><w:r><w:t>press</w:t></w:r></w:hyperlink></w:p>' +
		'<w:p><w:r><w:rPr><w:color w:val="red;background:url(https://example.com/x)"/></w:rPr><w:t>styled</w:t></w:r></w:p>' +
		'<w:p><w:r><w:drawing><pic:pic xmlns:pic="pic"><pic:blipFill><a:blip r:link="far"/></pic:blipFill></pic:pic></w:drawing></w:r></w:p>';
	show(
		DOCUMENT_VIEWER,
		word(body, {
			"word/_rels/document.xml.rels": relations(
				["bad", "hyperlink", "javascript:alert(1)"],
				["far", "image", "https://example.com/x.png"],
			),
		}),
	);
	await shown();
	const document = one("[data-office-document]")!;
	assert.match(document.textContent ?? "", /<script>alert\(1\)<\/script>/);
	assert.equal(document.querySelectorAll("script, style, iframe, object, a, [src]").length, 0);
	assert.doesNotMatch(document.innerHTML, /url\(|javascript:/);
	assert.deepEqual(page.errors, []);
});

it("draws a deck's slides as they come near, with their numbers and speaker notes", async (t) => {
	const watched: ((slide: string) => void)[] = [];
	class Observer {
		#place: HTMLElement | undefined;
		constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
			watched.push((slide) => {
				if (this.#place?.dataset.officeSlide === slide) tell([{ isIntersecting: true }]);
			});
		}
		observe(place: HTMLElement) {
			this.#place = place;
		}
		disconnect() {}
	}
	t.mock.getter(globalThis, "IntersectionObserver", () => Observer as never);
	const title = (words: string) => shape('<p:ph type="title"/>', text(words));
	show(
		DECK_VIEWER,
		deck([
			{ shapes: title("First"), notes: "Say hello" },
			{ shapes: title("Second"), show: "0" },
		]),
	);
	await shown();
	const said = (slide: number) => one(`[data-office-slide="${slide}"]`)?.textContent ?? "";
	for (const near of watched) near("1");
	await waitFor(() => assert.match(said(1), /Slide 1 of 2.*First/s));
	assert.match(one('[data-office-slide="1"] details')?.textContent ?? "", /Say hello/);
	assert.equal(said(2), "Slide 2 of 2");
	for (const near of watched) near("2");
	await waitFor(() => assert.match(said(2), /Slide 2 of 2 \(hidden\).*Second/s));
	assert.deepEqual(page.errors, []);
});

it("says why a file can't be shown", async () => {
	const says = async (words: RegExp) =>
		waitFor(() => {
			const status = statuses.at(-1);
			assert.ok(status?.kind === "failed");
			assert.match(status.text, words);
		});
	show(DOCUMENT_VIEWER, Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0));
	await says(/older Office format/);
	show(DOCUMENT_VIEWER, new Uint8Array(4), FILE_MAX + 1);
	await says(/too large/);
	show(SHEET_VIEWER, word("").slice(0, 50));
	await says(/damaged/);
	assert.deepEqual(page.errors, []);
});
