import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, forbidden } from "@earendil-works/pi-roam/v1";
import { Files, type FilesReach } from "@earendil-works/pi-roam/v1/files";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import type { ViewedFile, ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { waitFor } from "@testing-library/dom";
import { EDITOR_PATH, EDITOR_VERSION } from "../editor-address.ts";
import { DARK_KEY, FILE_KEY, NAME_KEY, PAGE_KEY, RUN_KEY } from "../frame-start.ts";
import { DiagramViewer } from "../viewer.tsx";
import { file, shape, svg } from "./diagrams.ts";

/** The origin of a sandboxed frame's messages. */
const ORIGIN = "null";
const PLACE = "01a2a52f-3210-73bd-8010-6d3533c44215/01a2a52f-3293-73bd-8010-6d80a37ac895";
const FULL = { namespace: "rcarmo.drawio", key: "refused", params: [] };

let page: PageStandIns | undefined;
let disk = "";
let version = 1;
let refusing = false;
const statuses: ViewerStatus[] = [];
/** What was asked of the editor's route. */
const asked: string[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
	version = 1;
	refusing = false;
	statuses.length = 0;
	asked.length = 0;
	// The upload route: what is put there is the file.
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		if (url.startsWith(EDITOR_PATH)) {
			asked.push(url);
			return url.endsWith("/gone.js") ? new Response(null, { status: 404 }) : new Response("draw.io's");
		}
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

/** The viewer on file `name` holding `text`, for a person with Use or Read alone; `before` runs before it renders. */
async function viewing(name: string, text: string, access: "use" | "read" = "use", before = () => {}) {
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
	before();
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
	const held = {
		shown: "",
		sent: [] as string[],
		files: [] as { [FILE_KEY]: number; file?: Blob }[],
		pages: [] as string[],
		names: [] as string[],
		dark: [] as boolean[],
		actions: [] as string[],
	};
	const speaker = {
		postMessage: (told: unknown) => {
			if (typeof told === "string") return queueMicrotask(() => hear(told));
			const text = told as Record<string, never>;
			if (RUN_KEY in text) queueMicrotask(() => (text[RUN_KEY] as string[]).forEach(hear));
			else if (PAGE_KEY in text) held.pages.push(text[PAGE_KEY]);
			else if (NAME_KEY in text) held.names.push(text[NAME_KEY]);
			else if (DARK_KEY in text) held.dark.push(text[DARK_KEY]);
			else held.files.push(text as unknown as (typeof held.files)[number]);
		},
	};
	const hear = (text: string) => {
		const message = JSON.parse(text) as { action: string; xml?: string; format?: string; actionName?: string };
		held.sent.push(message.action);
		if (message.action === "invokeAction") held.actions.push(message.actionName!);
		else if (message.action === "load") {
			held.shown = message.xml!;
			say({ event: "load" });
		} else if (message.action === "merge") {
			// The real one tells its own change as an edit too.
			if (held.shown !== message.xml) say({ event: "autosave", xml: message.xml });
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
	};
	// jsdom loads no frame: the window in it is the test's.
	Object.defineProperty(frame, "contentWindow", { configurable: true, value: speaker });
	const ask = (data: unknown, origin = ORIGIN) =>
		window.dispatchEvent(Object.assign(new window.Event("message"), { data, origin, source: speaker }));
	const say = (message: object, origin?: string) => ask(JSON.stringify(message), origin);
	return {
		frame,
		held,
		ask,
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
	assert.equal(new URL(drawio.frame.src).pathname, `${EDITOR_PATH}/${EDITOR_VERSION}/index.html`);
	assert.match(drawio.frame.getAttribute("sandbox")!, /allow-scripts/);
	assert.doesNotMatch(drawio.frame.getAttribute("sandbox")!, /same-origin|top-navigation/);
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	assert.match(drawio.held.shown, /Shop/);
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

it("hands the frame draw.io's files, and none from elsewhere", async () => {
	await viewing("a.drawio", file(shape("a", "Shop")));
	const drawio = await editor();
	const names = ["js/app.min.js", "img/a b.svg", "gone.js", "../../../pi.files/download/x", "/etc/passwd", ""];
	for (const [id, name] of names.entries()) drawio.ask({ [FILE_KEY]: id, name });
	await waitFor(() => assert.equal(drawio.held.files.length, names.length));
	const got = new Map(drawio.held.files.map((answer) => [answer[FILE_KEY], answer.file]));
	assert.equal(await got.get(0)?.text(), "draw.io's");
	assert.deepEqual(
		names.map((_, id) => got.get(id) !== undefined),
		[true, true, false, false, false, false],
	);
	const at = `${EDITOR_PATH}/${EDITOR_VERSION}`;
	assert.deepEqual(asked, [`${at}/js/app.min.js`, `${at}/img/a%20b.svg`, `${at}/gone.js`]);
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

it("doesn't take an agent's edit, told by the editor as a change, for the person's", async () => {
	await viewing("a.drawio", file(shape("a", "Shop")));
	const drawio = await editor();
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	const next = file(shape("a", "Shop"), shape("b", "Queue"));
	disk = next;
	version++;
	await waitFor(() => assert.match(drawio.held.shown, /Queue/), { timeout: 4000 });
	const merged = drawio.held.sent.lastIndexOf("merge");
	await waitFor(() => assert.ok(drawio.held.sent.indexOf("status", merged) !== -1), { timeout: 200 });
	assert.deepEqual(drawio.held.sent.slice(merged - 2, merged + 2), ["export", "merge", "merge", "export"]);
	assert.equal(disk, next);
});

it("leaves the editor alone behind another view of the file, and catches up as it shows again", async (t) => {
	const sized: (() => void)[] = [];
	class Observer {
		constructor(tell: () => void) {
			sized.push(tell);
		}
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	await viewing("a.drawio", file(shape("a", "Shop")), "use", () => {
		t.mock.getter(globalThis, "ResizeObserver", () => Observer as never);
	});
	const drawio = await editor();
	const show = (shown: boolean) => {
		Object.defineProperty(drawio.frame, "checkVisibility", { configurable: true, value: () => shown });
		for (const tell of sized) tell();
	};
	show(false);
	drawio.start();
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual(drawio.held.sent, ["configure"]);
	show(true);
	await waitFor(() => assert.equal(status(), "Saved"));
	assert.match(drawio.held.shown, /Shop/);
	show(false);
	disk = file(shape("a", "Shop"), shape("b", "Queue"));
	version++;
	await new Promise((resolve) => setTimeout(resolve, 2300));
	assert.doesNotMatch(drawio.held.shown, /Queue/);
	show(true);
	await waitFor(() => assert.match(drawio.held.shown, /Queue/), { timeout: 1000 });
	assert.deepEqual(page!.errors, []);
});

it("draws a plain picture anew when it is written again", async (t) => {
	const drawn: string[] = [];
	t.mock.method(globalThis.URL, "createObjectURL", (blob: Blob) => {
		void blob.text().then((text) => drawn.push(text));
		return "blob:picture";
	});
	t.mock.method(globalThis.URL, "revokeObjectURL", () => {});
	const picture = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg"><path fill="${fill}"/></svg>`;
	await viewing("logo.svg", picture("red"));
	await waitFor(() => assert.match(drawn.at(-1) ?? "", /red/));
	disk = picture("blue");
	version++;
	await waitFor(() => assert.match(drawn.at(-1) ?? "", /blue/), { timeout: 4000 });
	assert.deepEqual(page!.errors, []);
});

it("tells the editor the file's name and Pi Roam's own scheme", async () => {
	await viewing("shop.drawio.svg", "");
	const drawio = await editor();
	assert.equal(new URL(drawio.frame.src).searchParams.get(DARK_KEY), "0");
	drawio.start();
	await waitFor(() => assert.equal(status(), "Saved"));
	assert.deepEqual(drawio.held.names, ["shop"]);
	document.documentElement.dataset["colorScheme"] = "dark";
	await waitFor(() => assert.equal(drawio.held.dark.at(-1), true));
	drawio.draw(file(shape("a", "Shop")));
	await waitFor(() => assert.match(disk, /^<svg/));
});

it("zooms for a reader", async () => {
	const standIns = await viewing("a.drawio", file(shape("a", "Shop")), "read");
	const drawio = await editor();
	drawio.start();
	for (const name of ["Zoom in", "Zoom out", "Fit"])
		await standIns.user.click(await standIns.screen.findByRole("button", { name }));
	await waitFor(() => assert.deepEqual(drawio.held.actions, ["zoomIn", "zoomOut", "smartFit"]));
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

it("turns a diagram's pages for a reader", async () => {
	const two = file(shape("a", "Shop")).replace(
		"</mxfile>",
		`${/<diagram[\s\S]*<\/diagram>/.exec(file(shape("b", "Queue")))![0].replace(/id="[^"]*" name="[^"]*"/, 'id="p2" name="Second"')}</mxfile>`,
	);
	const standIns = await viewing("a.drawio", two, "read");
	const drawio = await editor();
	drawio.start();
	const second = await standIns.screen.findByRole("tab", { name: "Second" });
	const loads = () => drawio.held.sent.filter((action) => action === "load").length;
	const before = loads();
	await standIns.user.click(second);
	await waitFor(() => assert.equal(loads(), before + 1));
	assert.deepEqual(drawio.held.pages, ["p2"], "said before the load that shows it");
	assert.equal(second.getAttribute("aria-selected"), "true");
	assert.equal(disk, two);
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
	const frame = document.querySelector("[data-drawio-frame]")!;
	assert.ok(frame.hasAttribute("data-blank"), "draw.io's own word that it loads is hidden");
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
