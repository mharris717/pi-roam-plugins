// The gallery on a page: a folder's images as tiles, picking one or two of them, its subfolders and the uploads folder.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, type EpochMs, str } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type FolderEntry, FolderEntryOrder, FolderListing } from "@earendil-works/pi-roam/v1/files";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { fireEvent, waitFor } from "@testing-library/dom";
import { Gallery } from "../gallery.tsx";
import type { FilesAccess, ImageFile } from "../picture-load.ts";
import { imagesPlugin } from "../plugin.ts";
import imagesWeb from "../web.tsx";

const FOLDERS: Readonly<Record<string, readonly string[]>> = {
	"/work": ["shots/", "a.png", "notes.txt", "b.JPG", "c.svg"],
	"/work/shots": ["d.gif"],
	"/uploads/1": ["mask.png"],
};

const entries = (path: string): FolderEntry[] =>
	(FOLDERS[path] ?? []).map((row) => {
		const name = row.replace("/", "");
		const folder = row !== name;
		return {
			name,
			path: `${path}/${name}`,
			kind: folder ? "directory" : "file",
			size: 10,
			modified: 1 as EpochMs,
			bucket: folder ? 0 : 1,
		};
	});

/** A folder's rows, as the Files plugin keeps them behind a listing. */
const Rows = imagesPlugin.local("test-rows", {
	version: 1,
	params: { path: str() },
	members: { rows: FolderEntryOrder },
});

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

async function open(on: { compare?: (names: string[]) => void; mask?: (name: string) => void } = {}) {
	const files = { attach: async () => ({ url: "/x", path: "/uploads/1/image.png" }) } as unknown as FilesAccess;
	page = await pageStandIns(
		{
			as: { person: ids.person("owner"), name: "Owner", owner: true },
			tree: { workspace: ids.workspace("pi"), kind: ids.kind("pi.things.pi"), name: "Root" },
			serve: [
				{
					serve: (host) => {
						host.serve(Rows, ({ path }, self) => ({
							rows: self.ordered(async () => ({ value: entries(path), detach: () => {} })),
						}));
						host.serve(
							FolderListing,
							({ path }, _principal, _admitted, self) => {
								return {
									entries: self.list("entries", self.get(Rows, { path }).rows, { first: 100 }).value,
									status: constant({ kind: "read", count: entries(path).length } as const),
									more: async () => null,
									refresh: async () => null,
								};
							},
							{ admit: () => constant(allow({ access: "use" as const })) },
						);
					},
				},
			],
			builtIns: ["things", "chrome", "commands", "preferences"],
			facets: [{ name: "rcarmo.images", facet: imagesWeb }],
			address: "/",
		},
		context,
	);
	const names = (list: readonly ImageFile[]) => list.map(({ name }) => name);
	page.render(
		<Gallery
			conversation={"main" as ConversationKey}
			files={files}
			folder="/work"
			hidden={false}
			machine={"m" as MachineId}
			onCompare={(first, second) => on.compare?.(names([first, second]))}
			onMask={(file) => on.mask?.(file.name)}
			session={ids.session("s")}
		/>,
	);
}

const tiles = () =>
	[...document.querySelectorAll("[data-images-tile]")].map((tile) => tile.getAttribute("data-images-tile"));
/** Presses what `selector` names, once the page shows it. */
const press = async (selector: string) => {
	await waitFor(() => assert.equal(has(selector), true));
	fireEvent.click(document.querySelector(selector)!);
};
const has = (selector: string) => document.querySelector(selector) !== null;

it("shows a folder's images alone and offers masking for one, comparing for two", async () => {
	const masked: string[] = [];
	const compared: string[][] = [];
	await open({ mask: (name) => masked.push(name), compare: (names) => compared.push(names) });
	await waitFor(() => assert.deepEqual(tiles(), ["a.png", "b.JPG", "c.svg"]));
	assert.equal(has("[data-images-mask]"), false);

	await press('[data-images-tile="a.png"]');
	await press("[data-images-mask]");
	assert.deepEqual(masked, ["a.png"]);

	await press('[data-images-tile="b.JPG"]');
	await waitFor(() => assert.equal(has("[data-images-mask]"), false));
	await press("[data-images-compare]");
	// A third takes the older one's place.
	await press('[data-images-tile="c.svg"]');
	await waitFor(() =>
		assert.equal(document.querySelector('[data-images-tile="a.png"]')?.getAttribute("aria-pressed"), "false"),
	);
	await press("[data-images-compare]");
	assert.deepEqual(compared, [
		["a.png", "b.JPG"],
		["b.JPG", "c.svg"],
	]);
});

it("opens a subfolder and the uploads folder, letting go of what was picked", async () => {
	await open();
	await waitFor(() => assert.equal(tiles().length, 3));
	await press('[data-images-tile="a.png"]');
	await press("[data-images-folder]");
	await waitFor(() => assert.deepEqual(tiles(), ["d.gif"]));
	assert.equal(has("[data-images-mask]"), false);

	await press('[data-images-source="uploads"]');
	await waitFor(() => assert.deepEqual(tiles(), ["mask.png"]));
});
