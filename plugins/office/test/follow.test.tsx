// A file written again while a viewer shows it.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { FileShown, Files, type FilesReach } from "@earendil-works/pi-roam/v1/files";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import type { ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { waitFor } from "@testing-library/dom";
import { placeOf } from "../follow.ts";
import { TABLE_VIEWER } from "../table-viewer.tsx";

const PLACE = "01a2a52f-3210-73bd-8010-6d3533c44215/01a2a52f-3293-73bd-8010-6d80a37ac895";
const URL = `/x/pi.files/download/${PLACE}/home/stock.csv`;
const realFetch = globalThis.fetch;

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
	globalThis.fetch = realFetch;
});

/** Table on a file holding `text`; the pane's facts never change, as for a file opened through a link. */
async function shown(text: string) {
	const file = { text, version: 1, reads: 0, refreshed: 0, fails: 0, onRead: () => {} };
	globalThis.fetch = (async () => {
		file.reads++;
		if (file.fails > 0) {
			file.fails--;
			throw new TypeError("the connection was lost");
		}
		const answer = new Response(file.text);
		file.onRead();
		return answer;
	}) as typeof fetch;
	const unused = async () => {
		throw new Error("not asked in this test");
	};
	const reach = constant<FilesReach>({ kind: "use" });
	page = await pageStandIns(
		{
			tree: { workspace: ids.workspace("pi"), kind: ids.kind("pi.things.pi"), name: "Root" },
			serve: [
				{
					serve: (host) => {
						host.serve(
							Files,
							() => ({
								home: constant({ kind: "failed" as const, details: "" }),
								access: reach,
								refresh: async () => null,
								folder: unused,
								makeFolder: unused,
								nearestFolder: unused,
								info: unused,
								search: unused,
								complete: unused,
								page: unused,
								attach: unused,
								read: unused,
								download: unused,
								upload: unused,
								entry: async () => ({
									kind: "present" as const,
									entry: {
										name: "stock.csv",
										path: "/home/stock.csv",
										kind: "file" as const,
										size: file.text.length,
										modified: file.version as never,
									},
								}),
							}),
							{ admit: () => constant(allow({ access: "use" as const })) },
						);
						host.serve(
							FileShown,
							() => ({
								entry: constant({ kind: "failed" as const, details: "" }) as never,
								refresh: async () => {
									file.refreshed++;
									return null;
								},
							}),
							{ admit: () => constant(allow({ access: "use" as const })) },
						);
					},
				},
			],
			builtIns: ["things", "preferences"],
		},
		context,
	);
	const viewed: ViewedFile = {
		name: "stock.csv",
		path: "/home/stock.csv",
		size: text.length,
		text: async () => file.text,
		url: async () => URL,
		page: unused,
	};
	const Viewer = TABLE_VIEWER.component;
	page.render(<Viewer file={viewed} onStatus={() => {}} />);
	return { page, file };
}

const write = (file: { text: string; version: number }, text: string) => {
	file.text = text;
	file.version++;
};
const cells = (column: number) =>
	[...document.querySelectorAll(`[data-office-table] tbody td:nth-child(${column + 2})`)].map((at) => at.textContent);
const filters = () =>
	[...document.querySelectorAll<HTMLInputElement>("[data-office-filter]")].map(({ value }) => value);
const soon = { timeout: 5000 };

it("shows a file written again, its filters and order kept", async () => {
	const { page, file } = await shown("Item,Cost\nPen,10\nInk,9\nBook,1200");
	await waitFor(() => assert.deepEqual(cells(0), ["Pen", "Ink", "Book"]));
	await page.user.type(document.querySelector('[data-office-filter="1"]')!, ">=10");
	await page.user.click(document.querySelector('[data-office-sort="1"]')!);
	await waitFor(() => assert.deepEqual(cells(0), ["Pen", "Book"]));
	// An unchanged file is looked at, not read again.
	const before = file.reads;
	await new Promise((resolve) => setTimeout(resolve, 2300));
	assert.equal(file.reads, before);
	write(file, `${file.text}\nLamp,40\nClip,1`);
	await waitFor(() => assert.deepEqual(cells(0), ["Pen", "Lamp", "Book"]), soon);
	assert.equal(file.reads, before + 1);
	assert.equal(file.refreshed, 1, "the pane's facts follow too");
	// The filter and the order go with their column, and end with it.
	write(file, "Id,Item,Cost\n1,Ink,9\n2,Pen,30\n3,Lamp,20");
	await waitFor(() => assert.deepEqual(cells(1), ["Lamp", "Pen"]), soon);
	assert.deepEqual(filters(), ["", "", ">=10"]);
	write(file, "Id,Item\n1,Ink\n2,Pen");
	await waitFor(() => assert.deepEqual(cells(1), ["Ink", "Pen"]), soon);
	assert.deepEqual(filters(), ["", ""]);
	assert.deepEqual(page.errors, []);
});

it("misses no write that lands as the file is first read, and reads again after a lost connection", async () => {
	const { page, file } = await shown("Item\nPen");
	file.onRead = () => {
		file.onRead = () => {};
		write(file, "Item\nInk");
	};
	await waitFor(() => assert.deepEqual(cells(0), ["Ink"]), soon);
	file.fails = 1;
	write(file, "Item\nBook");
	await waitFor(() => assert.equal(file.fails, 0), soon);
	assert.deepEqual(cells(0), ["Ink"], "what was read stays");
	await waitFor(() => assert.deepEqual(cells(0), ["Book"]), soon);
	assert.deepEqual(page.errors, []);
});

it("knows a file's place only from Pi Roam's own download address", () => {
	const [workspace, machine] = PLACE.split("/");
	assert.deepEqual(placeOf(URL), { workspace, machine });
	for (const other of ["blob:x", "/x/pi.files/download/a/b", `/x/pi.files/download/${PLACE}`])
		assert.equal(placeOf(other), undefined);
});
