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
import officeWeb from "../web.tsx";
import { deck, PNG, paragraph, relations, shape, text, word, wordPart, workbook } from "./fixtures.ts";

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
	const picture =
		'<w:p><w:r><w:drawing><wp:inline xmlns:wp="wp"><wp:extent cx="127000" cy="127000"/><wp:docPr id="1" name="" descr="A dot"/>' +
		'<a:graphic><a:graphicData><pic:pic xmlns:pic="pic"><pic:blipFill><a:blip r:embed="i"/></pic:blipFill></pic:pic></a:graphicData>' +
		"</a:graphic></wp:inline></w:drawing></w:r></w:p>";
	show(
		DOCUMENT_VIEWER,
		word(
			`${paragraph("Title", '<w:outlineLvl w:val="0"/>')}${picture}<w:p><w:r><w:t>body</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>`,
			{
				"word/media/dot.png": PNG,
				"word/footnotes.xml": wordPart("footnotes", `<w:footnote w:id="2">${paragraph("a note")}</w:footnote>`),
				"word/comments.xml": wordPart(
					"comments",
					`<w:comment w:id="0" w:author="Ben">${paragraph("Check")}</w:comment>`,
				),
				"word/_rels/document.xml.rels": relations(
					["i", "image", "media/dot.png"],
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
