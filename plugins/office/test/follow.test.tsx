// A file written again while a viewer shows it.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { FileShown, Files, type FilesReach } from "@earendil-works/pi-roam/v1/files";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import type { ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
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

it("shows a file written again, its filters and order kept", async () => {
	let disk = "Item,Cost\nPen,10\nInk,9\nBook,1200";
	let version = 1;
	let reads = 0;
	let reread = () => {};
	globalThis.fetch = (async () => {
		reads++;
		return new Response(disk);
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
										size: disk.length,
										modified: version as never,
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
									reread();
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
	const viewed = (): ViewedFile => ({
		name: "stock.csv",
		path: "/home/stock.csv",
		size: disk.length,
		text: async () => disk,
		url: async () => URL,
		page: unused,
	});
	const Viewer = TABLE_VIEWER.component;
	/** The File pane's part: the facts read anew are another `ViewedFile`. */
	function Pane() {
		const [file, setFile] = useState(viewed);
		reread = () => setFile(viewed());
		return <Viewer file={file} onStatus={() => {}} />;
	}
	page.render(<Pane />);
	const items = () =>
		[...document.querySelectorAll("[data-office-table] tbody td:nth-child(2)")].map((at) => at.textContent);
	await waitFor(() => assert.deepEqual(items(), ["Pen", "Ink", "Book"]));
	await page.user.type(document.querySelector('[data-office-filter="1"]')!, ">=10");
	await page.user.click(document.querySelector('[data-office-sort="1"]')!);
	await waitFor(() => assert.deepEqual(items(), ["Pen", "Book"]));
	// An unchanged file is looked at, not read again.
	const before = reads;
	await new Promise((resolve) => setTimeout(resolve, 2300));
	assert.equal(reads, before);
	disk += "\nLamp,40\nClip,1";
	version++;
	await waitFor(() => assert.deepEqual(items(), ["Pen", "Lamp", "Book"]), { timeout: 4000 });
	assert.equal(reads, before + 1);
	assert.deepEqual(page.errors, []);
});

it("knows a file's place only from Pi Roam's own download address", () => {
	const [workspace, machine] = PLACE.split("/");
	assert.deepEqual(placeOf(URL), { workspace, machine });
	for (const other of ["blob:x", "/x/pi.files/download/a/b", `/x/pi.files/download/${PLACE}`])
		assert.equal(placeOf(other), undefined);
});
