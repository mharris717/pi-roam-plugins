import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, forbidden } from "@earendil-works/pi-roam/v1";
import { Files, type FilesReach } from "@earendil-works/pi-roam/v1/files";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import type { ViewedFile, ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { waitFor } from "@testing-library/dom";
import { EditorSource } from "../contract.ts";
import { DiagramViewer } from "../viewer.tsx";
import { file, shape, svg } from "./diagrams.ts";

const ORIGIN = "https://draw.example.test";
const PLACE = "01a2a52f-3210-73bd-8010-6d3533c44215/01a2a52f-3293-73bd-8010-6d80a37ac895";
const FULL = { namespace: "rcarmo.drawio", key: "refused", params: [] };

let page: PageStandIns | undefined;
let disk = "";
let version = 1;
let refusing = false;
const statuses: ViewerStatus[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
	version = 1;
	refusing = false;
	statuses.length = 0;
	// The upload route: what is put there is the file.
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		if (init?.method === "PUT") {
			disk = String(init.body);
			version++;
		}
		return new Response(disk);
	}) as typeof fetch;
});
afterEach(async () => {
	await page?.close(context);
	page = undefined;
	globalThis.fetch = realFetch;
});

/** The viewer on file `name` holding `text`, for a person with Use or Read alone. */
async function viewing(name: string, text: string, access: "use" | "read" = "use") {
	disk = text;
	const path = `/home/${name}`;
	const unused = async () => {
		throw new Error("not asked in these tests");
	};
	page = await pageStandIns(
		{
			tree: { workspace: ids.workspace("pi"), kind: ids.kind("pi.things.pi"), name: "Root" },
			serve: [
				{
					serve: (host) => {
						host.serve(EditorSource, () => ({ url: constant(`${ORIGIN}/`) }), {
							admit: () => constant(allow({})),
						});
						host.serve(
							Files,
							() => ({
								home: constant({ kind: "failed" as const, details: "" }),
								access: constant<FilesReach>(
									access === "use" ? { kind: "use" } : { kind: "read", folders: ["/home"] },
								),

								refresh: async () => null,
								folder: unused,
								makeFolder: unused,
								nearestFolder: unused,
								info: unused,
								search: unused,
								complete: unused,
								page: unused,
								attach: unused,
								read: async () => ({ kind: "text" as const, text: disk, size: disk.length }),
								download: async () => ({ url: `/x/pi.files/download/${PLACE}${path}` }),
								upload: async () => {
									if (refusing) throw forbidden("full", { message: FULL });
									return { url: `/x/pi.files/upload/${PLACE}${path}` };
								},
								entry: async () => ({
									kind: "present" as const,
									entry: { name, path, kind: "file" as const, size: disk.length, modified: version as never },
								}),
							}),
							{ admit: () => constant(allow({ access })) },
						);
					},
				},
			],
			builtIns: ["things", "preferences"],
		},
		context,
	);
	const viewed: ViewedFile = {
		name,
		path,
		size: text.length,
		text: async () => disk,
		url: async () => `/x/pi.files/download/${PLACE}${path}`,
		page: unused,
	};
	const onStatus = (status: ViewerStatus) => statuses.push(status);
	page.render(<DiagramViewer file={viewed} onStatus={onStatus} />);
	return page;
}

/** draw.io as the frame speaks: what it was sent, answered as the real one does. */
async function editor() {
	const frame = await waitFor(() => {
		const found = document.querySelector<HTMLIFrameElement>("[data-drawio-frame]");
		assert.ok(found !== null);
		return found;
	});
	const held = { shown: "", sent: [] as string[], targets: new Set<string>() };
	const speaker = {
		postMessage: (text: string, target: string) => {
			const message = JSON.parse(text) as { action: string; xml?: string; format?: string };
			held.sent.push(message.action);
			held.targets.add(target);
			queueMicrotask(() => {
				if (message.action === "load") {
					held.shown = message.xml!;
					say({ event: "load" });
				} else if (message.action === "merge") {
					held.shown = message.xml!;
					say({ event: "merge", message });
				} else if (message.action === "export")
					say(
						message.format === "xml"
							? { event: "export", xml: held.shown, message }
							: {
									event: "export",
									data: `data:image/svg+xml;base64,${btoa(svg(held.shown, "<g>new</g>"))}`,
									message,
								},
					);
			});
		},
	};
	// jsdom loads no frame: the window in it is the test's.
	Object.defineProperty(frame, "contentWindow", { configurable: true, value: speaker });
	const say = (message: object, origin = ORIGIN) =>
		window.dispatchEvent(
			Object.assign(new window.Event("message"), { data: JSON.stringify(message), origin, source: speaker }),
		);
	return {
		frame,
		held,
		say,
		start: () => {
			say({ event: "configure" });
			say({ event: "init" });
		},
		draw: (xml: string, origin?: string) => {
			held.shown = xml;
			say({ event: "autosave", xml }, origin);
		},
	};
}

const status = () => document.querySelector("[data-drawio-status]")?.textContent;
/** Everything the viewer says around the frame. */
const said = () => document.querySelector("[data-drawio-viewer]")?.textContent ?? "";
const state = () => document.querySelector("[data-drawio-viewer]")?.getAttribute("data-drawio-state");

it("opens a diagram in the sandboxed editor and saves what is drawn", async () => {
	await viewing("a.drawio", file(shape("a", "Shop")));
	const drawio = await editor();
	assert.equal(status(), "Opening the diagram editor…");
	assert.equal(new URL(drawio.frame.src).origin, ORIGIN);
	assert.match(drawio.frame.getAttribute("sandbox")!, /allow-scripts/);
	assert.doesNotMatch(drawio.frame.getAttribute("sandbox")!, /top-navigation/);
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	assert.match(drawio.held.shown, /Shop/);
	assert.deepEqual([...drawio.held.targets], [ORIGIN], "a diagram goes to the editor's origin alone");
	drawio.draw(file(shape("a", "Shop", 40)));
	await waitFor(() => assert.match(disk, /x="40"/));
	await waitFor(() => assert.equal(status(), "Saved"));
	assert.deepEqual(statuses.at(-1), { kind: "shown" });
	assert.deepEqual(page!.errors, []);
});

it("hears nothing from another origin", async () => {
	await viewing("a.drawio", file(shape("a", "Shop")));
	const drawio = await editor();
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	drawio.draw(file(shape("a", "Evil")), "https://evil.example.test");
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.doesNotMatch(disk, /Evil/);
});

it("shows an agent's edit of the open file", async () => {
	await viewing("a.drawio", file(shape("a", "Shop")));
	const drawio = await editor();
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	disk = file(shape("a", "Shop"), shape("b", "Queue"));
	version++;
	await waitFor(() => assert.match(drawio.held.shown, /Queue/), { timeout: 4000 });
	assert.ok(drawio.held.sent.includes("merge"));
});

it("is a viewer that never saves with Read alone", async () => {
	const before = file(shape("a", "Shop"));
	await viewing("a.drawio", before, "read");
	const drawio = await editor();
	assert.equal(new URL(drawio.frame.src).searchParams.get("chrome"), "0");
	drawio.start();
	await waitFor(() => assert.equal(state(), "saved"));
	assert.equal(status(), "View only");
	drawio.draw(file(shape("a", "Changed")));
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(disk, before);
});

it("says why a save was refused and saves at Try again", async () => {
	const standIns = await viewing("a.drawio", file(shape("a", "Shop")));
	const drawio = await editor();
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	refusing = true;
	drawio.draw(file(shape("a", "Shop", 40)));
	await waitFor(() => assert.match(said(), /Not saved: /));
	assert.doesNotMatch(disk, /x="40"/);
	refusing = false;
	await standIns.user.click(standIns.screen.getByRole("button", { name: "Try again" }));
	await waitFor(() => assert.match(disk, /x="40"/));
	assert.equal(said(), "Saved");
});

it("says where a file breaks, without an editor up", async () => {
	await viewing("a.drawio", "<mxfile>\n<diagram>");
	await waitFor(() => assert.match(said(), /line 2/));
	assert.equal(disk, "<mxfile>\n<diagram>");
});

it("shows an SVG without a diagram as a picture, no frame", async () => {
	Object.assign(URL, { createObjectURL: () => "blob:picture", revokeObjectURL: () => {} });
	await viewing("logo.svg", '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
	await waitFor(() => assert.ok(document.querySelector("img[data-drawio-picture]") !== null));
	assert.equal(document.querySelector("iframe"), null);
});

it("draws an SVG's picture anew at a save", async () => {
	await viewing("flow.drawio.svg", svg(file(shape("a", "Shop")), "<g>old</g>"));
	const drawio = await editor();
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	drawio.draw(file(shape("a", "Shop", 40)));
	await waitFor(() => assert.match(disk, /<g>new<\/g>/));
	assert.match(disk, /x=&#34;40&#34;/);
});
