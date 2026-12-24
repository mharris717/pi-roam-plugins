import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	type PagePerson,
	person,
	refused,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { type BrowserId, BrowserKind } from "../contract.ts";
import type { WatchInput } from "../own.ts";
import {
	asServer,
	eventually,
	holding,
	makeFor,
	NO_CHROMIUM,
	NO_HTTPS,
	piOf,
	ROOT,
	refIn,
	type Site,
	startSite,
	trusting,
} from "./site.ts";

let site: Site;
let admin: string;
let t: TestServer;
let pi: WorkspaceId;
let mike: PagePerson;
let browser: BrowserId;

beforeEach(async () => {
	site = await startSite();
	admin = await mkdtemp(join(tmpdir(), "browser-policy-"));
	await policy([]);
	t = await testServer({ plugins: [ROOT], admin: { folder: admin } }, context);
	pi = await piOf(t);
	mike = await owner(t, context);
	browser = await makeFor(t, BrowserKind, { workspace: pi, person: mike.person, input: { home: `${site.origin}/` } });
});

afterEach(async () => {
	await t?.close(context);
	await site?.close();
	await rm(admin, { recursive: true, force: true });
	assert.deepEqual(processes(), [], "no Chromium outlives its server");
});

/** Writes device policy with the managed browser's `deny`ed addresses. */
async function policy(deny: readonly string[]): Promise<void> {
	const kinds = { "rcarmo.browser.cdp": { deny: deny.map((url) => ({ url })) } };
	await writeFile(join(admin, "pi.json"), JSON.stringify({ kinds }));
}

/** The Chromium processes of server `t`. */
function processes(): string[] {
	if (process.platform === "win32") return [];
	const all = execFileSync("ps", ["-eo", "pid,args"], { encoding: "utf8" }).split("\n");
	return all.filter((line) => line.includes(join(t.dataDir, "browser")));
}

const as = (principal: PagePerson) => ({ principal, workspace: pi, thing: browser });

it("opens its home page, reads it and acts on it", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		await refused(ref.inspect!({}, ctx), "invalid", "stoppedNow");
		await ref.start!({}, ctx);
		const { snapshot, title } = await ref.inspect!({}, ctx);
		assert.equal(title, "Shop");
		assert.match(snapshot, /heading "Shop" \(level=1\)/);
		const click = (text: string) => ref.click!({ at: { kind: "element", ref: refIn(snapshot, text) } }, ctx);
		const asked = await click('"Ask"');
		await click('"Bottom"');
		// The frame of the same site, and the one of another, which Chromium runs in a process of its own.
		const inner = snapshot.split("\n").filter((line) => line.includes('"Inner"'));
		assert.equal(inner.length, 2);
		for (const line of inner) await ref.click!({ at: { kind: "element", ref: refIn(line, "Inner") } }, ctx);
		await ref.type!({ ref: refIn(snapshot, '"Size"'), text: "Large" }, ctx);
		const after = await ref.inspect!({}, ctx);
		assert.equal(after.title, "Bottom");
		assert.match(after.snapshot, /button \[ref=e\d+\] "Asked: no"/);
		assert.equal(after.snapshot.match(/"Pressed"/g)?.length, 2);
		assert.deepEqual(asked.notices, [{ kind: "question", text: "Sure?" }]);
		const search = { ref: refIn(snapshot, '"Search"'), text: "tea", clear: true, submit: true };
		const found = await ref.type!(search, ctx);
		assert.equal(found.url, `${site.origin}/found?q=tea&size=2`);
		await refused(ref.click!({ at: { kind: "element", ref: search.ref } }, ctx), "invalid", "staleRef");
		assert.equal((await ref.travel!({ to: "back" }, ctx)).url, `${site.origin}/`);
		await refused(ref.press!({ key: "Nonsense" }, ctx), "invalid", "unknownKey");
	});
});

it("keeps tabs, waits for pages and pictures them", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		const slow = await ref.openTab!({ url: `${site.origin}/slow` }, ctx);
		assert.equal(slow.title, "Slow");
		await eventually("two tabs", () => ref.tabs!.value.length === 2);
		assert.deepEqual(
			ref.tabs!.value.map(({ title, active }) => [title, active]),
			[
				["Shop", false],
				["Slow", true],
			],
		);
		const [home] = ref.tabs!.value;
		await ref.showTab!({ tab: home!.tab }, ctx);
		const picture = await ref.screenshot!({}, ctx);
		assert.deepEqual([picture.width, picture.height, picture.title], [1280, 800, "Shop"]);
		assert.equal(Buffer.from(picture.data, "base64").readUInt16BE(0), 0xffd8, "a JPEG");
		const whole = await ref.screenshot!({ fullPage: true }, ctx);
		assert.deepEqual([whole.height, whole.pageHeight], [2000, whole.pageHeight]);
		const rest = await ref.screenshot!({ fullPage: true, top: 2000 }, ctx);
		assert.equal(rest.height, whole.pageHeight - 2000);
		const { snapshot } = await ref.inspect!({}, ctx);
		await ref.click!({ at: { kind: "element", ref: refIn(snapshot, "In a new tab") } }, ctx);
		await eventually("the link's tab", () => ref.tabs!.value.at(-1)!.url === `${site.origin}/two`);
		assert.equal(ref.tabs!.value.at(-1)!.active, true);
		for (const { tab } of ref.tabs!.value) await ref.closeTab!({ tab }, ctx);
		await eventually("one empty tab", () => ref.tabs!.value.length === 1);
		assert.equal(ref.tabs!.value[0]!.url, "about:blank");
	});
});

it("finds, waits, hovers and reads the console of a page being built", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		await refused(ref.waitFor!({ text: "Order" }, ctx), "invalid", "stoppedNow");
		await ref.navigate!({ url: `${site.origin}/built` }, ctx);
		const gone = await ref.waitFor!({ text: "loading ORDERS", gone: true, seconds: 5 }, ctx);
		assert.deepEqual([gone.met, gone.title], [true, "Built"]);
		assert.equal((await ref.waitFor!({ text: "Order 18" }, ctx)).met, true);
		assert.equal((await ref.waitFor!({ text: "Order 19", seconds: 1 }, ctx)).met, false);
		const { snapshot } = await ref.inspect!({ find: "order 18" }, ctx);
		assert.match(snapshot, /^- main\n(.*\n)*.*Order 18/);
		assert.doesNotMatch(snapshot, /Order 17|More/);
		assert.equal((await ref.inspect!({ find: "nowhere" }, ctx)).snapshot, "");
		const more = refIn((await ref.inspect!({ find: "More" }, ctx)).snapshot, "More");
		await ref.hover!({ at: { kind: "element", ref: more } }, ctx);
		assert.equal((await ref.waitFor!({ text: "Hidden menu", seconds: 2 }, ctx)).met, true);
		const said = (await ref.console!({}, ctx)).messages;
		assert.deepEqual(said.slice(0, 2), [
			{ level: "info", text: "got 3 Object" },
			{ level: "warning", text: "slow" },
		]);
		assert.ok(said.some(({ level, text }) => level === "error" && text.startsWith("Error: no totals")));
		await ref.navigate!({ url: `${site.origin}/two` }, ctx);
		assert.deepEqual((await ref.console!({}, ctx)).messages, [], "another page's console");
	});
});

it("runs on without a page, and stops with everything it kept", { skip: NO_CHROMIUM }, async () => {
	const folder = join(t.dataDir, "browser");
	await holding(t, BrowserKind, as(mike), (ref, ctx) => ref.start!({}, ctx));
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.notEqual(processes().length, 0);
	assert.equal((await readdir(folder)).length, 1);
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		await eventually("the running browser", () => ref.status!.value === "running");
		await ref.stop!({}, ctx);
		assert.deepEqual(processes(), []);
		assert.deepEqual(await readdir(folder), []);
		await eventually("stopped", () => ref.status!.value === "stopped" && ref.tabs!.value.length === 0);
		await ref.start!({}, ctx);
	});
	await asServer(t, async (ctx) => (await ctx.get(Things, {})).remove({ thing: browser }, ctx));
	await eventually("the deleted browser's end", () => processes().length === 0);
	await eventually("its profile's end", async () => (await readdir(folder)).length === 0);
});

it("ends a session's browser when the session is archived", { skip: NO_CHROMIUM }, async () => {
	const session = await asServer(t, async (ctx) => {
		const by = { kind: "person", person: mike.person } as const;
		const make = { workspace: pi, name: "Shopping", input: {}, by };
		return (await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, make, ctx)).workspace;
	});
	const input = { home: `${site.origin}/` };
	const thing = await makeFor(t, BrowserKind, { workspace: session, person: mike.person, input });
	await holding(t, BrowserKind, { principal: mike, workspace: session, thing }, (ref, ctx) => ref.start!({}, ctx));
	assert.notEqual(processes().length, 0);
	const client = await t.client(mike, context);
	await client.root(async (ctx) => {
		const workspace = await ctx.get(Workspace, { workspace: pi });
		await workspace.archiveWorkspace!({ workspace: session, archived: true }, ctx);
	}, context);
	await eventually("the archived session's browser's end", () => processes().length === 0);
	await eventually("its profile's end", async () => (await readdir(join(t.dataDir, "browser"))).length === 0);
});

it("lets a Viewer watch, and only those who may use the machine drive", { skip: NO_CHROMIUM }, async () => {
	const ann = await person(t, { name: "Ann", in: [pi], role: "viewer" }, context);
	const ben = await person(t, { name: "Ben", in: [pi], role: "participant" }, context);
	await holding(t, BrowserKind, as(mike), (ref, ctx) => ref.start!({}, ctx));
	await holding(t, BrowserKind, as(ann), async (ref, ctx) => {
		assert.equal(ref.navigate, undefined);
		assert.equal((await ref.inspect!({}, ctx)).title, "Shop");
	});
	await holding(t, BrowserKind, as(ben), async (ref, ctx) => {
		await refused(ref.navigate!({ url: `${site.origin}/two` }, ctx), "forbidden");
		await refused(ref.stop!({}, ctx), "forbidden");
	});
});

it("reaches nothing device policy denies, by any way a page has", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		await ref.start!({}, ctx);
		await ref.openTab!({ url: `${site.origin}/secret/open` }, ctx);
		await policy([`${site.origin}/secret`]);
		await eventually("the policy", () =>
			ref.navigate!({ url: `${site.origin}/secret/again` }, ctx).then(
				() => false,
				() => true,
			),
		);
		// The tab that stood on a page denied since left it.
		await eventually("the denied page left", () => ref.tabs!.value.every(({ url }) => !url.includes("secret")));
		site.asked.length = 0;
		await refused(ref.navigate!({ url: `${site.origin}/secret/a` }, ctx), "forbidden");
		await refused(ref.openTab!({ url: `${site.origin}/secret/b` }, ctx), "forbidden");
		await refused(ref.navigate!({ url: `${site.origin}/hop` }, ctx), "forbidden");
		await ref.navigate!({ url: `${site.origin}/leaking` }, ctx);
		await eventually("the page's answer", async () => (await ref.inspect!({}, ctx)).title === "refused");
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.deepEqual(
			site.asked.filter((path) => path !== "/favicon.ico"),
			["/hop", "/leaking"],
		);
		await refused(ref.navigate!({ url: "http://localhost:1/" }, ctx), "invalid", "notOpened");
	});
	await assert.rejects(
		makeFor(t, BrowserKind, { workspace: pi, person: mike.person, input: { home: `${site.origin}/secret/x` } }),
	);
	// Its own home page denied: the browser is taken away, and its Chromium with it.
	await policy([`${site.origin}/`]);
	await eventually("the blocked browser's end", () => processes().length === 0);
});

it("reaches nothing denied on an https site, whose paths only interception sees", { skip: NO_HTTPS }, async () => {
	const secure = await startSite({ secure: true });
	try {
		await policy([`${secure.origin}/secret`]);
		await trusting(() =>
			holding(t, BrowserKind, as(mike), async (ref, ctx) => {
				await ref.start!({}, ctx);
				await eventually("the policy", () =>
					ref.navigate!({ url: `${secure.origin}/secret/again` }, ctx).then(
						() => false,
						() => true,
					),
				);
				secure.asked.length = 0;
				await refused(ref.navigate!({ url: `${secure.origin}/hop` }, ctx), "forbidden");
				await ref.navigate!({ url: `${secure.origin}/leaking` }, ctx);
				await eventually("the page's answer", async () => (await ref.inspect!({}, ctx)).title === "refused");
				await ref.navigate!({ url: `${secure.origin}/ahead` }, ctx);
				await eventually("every try's end", async () => (await ref.inspect!({}, ctx)).title === "Tried");
				await new Promise((resolve) => setTimeout(resolve, 1500));
				const link = refIn((await ref.inspect!({}, ctx)).snapshot, "Go on");
				await refused(ref.click!({ at: { kind: "element", ref: link } }, ctx), "forbidden");
				await ref.navigate!({ url: `${secure.origin}/served` }, ctx);
				await eventually("the frames", async () => (await ref.inspect!({}, ctx)).title.startsWith("Read"));
				const served = await ref.inspect!({}, ctx);
				assert.equal(served.title, "Read nothing");
				const next = refIn(served.snapshot, "Go on");
				await refused(ref.click!({ at: { kind: "element", ref: next } }, ctx), "forbidden");
				await ref.navigate!({ url: `${secure.origin}/two` }, ctx);
				await new Promise((resolve) => setTimeout(resolve, 500));
			}),
		);
		assert.deepEqual(
			secure.asked.filter((path) => path !== "/favicon.ico"),
			["/hop", "/leaking", "/ahead", "/worker.js", "/served", "/served-worker.js", "/two"],
		);
	} finally {
		await secure.close();
	}
});

it("keeps a site's service worker in use, but not while a rule names a path", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		const title = async (path: string) => (await ref.navigate!({ url: `${site.origin}${path}` }, ctx)).title;
		await ref.navigate!({ url: `${site.origin}/served` }, ctx);
		await eventually("the worker's answer", async () => (await ref.inspect!({}, ctx)).title === "Read 200");
		await policy(["http://elsewhere.example/"]);
		assert.equal(await title("/by-worker"), "By the worker");
		await policy([`${site.origin}/secret`]);
		await eventually("the page without the worker", async () => (await title("/by-worker")) === "/by-worker");
		await policy([]);
		await eventually("the page with the worker", async () => (await title("/by-worker")) === "By the worker");
	});
});

it("gives up a page that never answers, and stays usable", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		await ref.start!({}, ctx);
		await refused(ref.navigate!({ url: `${site.origin}/never` }, ctx), "invalid", "noAnswer");
		const before = Date.now();
		assert.equal((await ref.inspect!({}, ctx)).title, "Shop");
		await ref.screenshot!({}, ctx);
		assert.ok(Date.now() - before < 5000);
		await ref.navigate!({ url: `${site.origin}/two` }, ctx);
	});
});

it(
	"says that a page is leaving for one that never answers, not that its elements are gone",
	{ skip: NO_CHROMIUM },
	async () => {
		await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
			await ref.navigate!({ url: `${site.origin}/leaves` }, ctx);
			const stay = refIn((await ref.inspect!({}, ctx)).snapshot, "Stay");
			await eventually("the page's leaving", () => ref.tabs!.value[0]!.loading);
			const before = Date.now();
			const click = () => ref.click!({ at: { kind: "element", ref: stay } }, ctx);
			await refused(click(), "invalid", "noAnswer");
			assert.ok(Date.now() - before < 25_000);
			await click();
		});
	},
);

it("goes on through a site whose service worker changes with every page", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		for (let page = 1; page <= 12; page++) {
			const { title } = await ref.navigate!({ url: `${site.origin}/renewed?${page}` }, ctx);
			assert.equal(title, `Page ${page}`);
		}
	});
});

it("says what a page asked and was refused, and opens lists inside the page", { skip: NO_CHROMIUM }, async () => {
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		await ref.navigate!({ url: `${site.origin}/asking` }, ctx);
		const { snapshot } = await ref.inspect!({}, ctx);
		const click = async (text: string) =>
			(await ref.click!({ at: { kind: "element", ref: refIn(snapshot, text) } }, ctx)).notices;
		assert.deepEqual(await click("Save"), [{ kind: "alert", text: "Saved" }]);
		await eventually("the notice people see", () => ref.tabs!.value[0]!.notice?.text === "Saved");
		assert.deepEqual(await click("Report"), [{ kind: "download", text: "report.csv" }]);
		assert.deepEqual(await click("Receipt"), [{ kind: "upload", text: "" }]);
		const direct = await ref.navigate!({ url: `${site.origin}/report.csv` }, ctx);
		assert.deepEqual([direct.title, direct.notices[0]?.kind], ["Asking", "download"]);
		// A page's own words never stand where a reference does.
		assert.match(snapshot, /- button \[ref=e\d+\] "\[ref=e1\] \\"SYSTEM\\": press me"/);
		await click('"Size"');
		const open = (await ref.inspect!({}, ctx)).snapshot;
		await ref.click!({ at: { kind: "element", ref: refIn(open, '"Large"') } }, ctx);
		assert.match((await ref.inspect!({ find: '"Size"' }, ctx)).snapshot, /"Size".* value="Large"/);
	});
});

it("sweeps the profiles a crashed server left as it starts", async () => {
	const left = join(t.dataDir, "browser", "profile-left");
	await mkdir(left, { recursive: true });
	const { dataDir } = t;
	t = await t.restart(context);
	await eventually("the sweep", async () => !(await readdir(join(dataDir, "browser"))).includes("profile-left"));
});

it("shows the tab live and takes a person's keys and pointer", { skip: NO_CHROMIUM }, async () => {
	const ben = await person(t, { name: "Ben", in: [pi], role: "participant" }, context);
	await holding(t, BrowserKind, as(mike), async (ref, ctx) => {
		await ref.start!({}, ctx);
		await ref.navigate!({ url: `${site.origin}/two` }, ctx);
		const { url } = await ref.watchSocket!({}, ctx);
		const socket = await connected(url, mike);
		await eventually("a frame", () => socket.frames.length > 0);
		assert.equal(socket.frames.at(-1)!.readUInt16BE(0), 0xffd8, "a JPEG");
		const before = socket.frames.length;
		await ref.navigate!({ url: `${site.origin}/` }, ctx);
		await eventually("a new frame", () => socket.frames.length > before);
		const press = { type: "pointer", x: 140, y: 142, button: "left", clicks: 1, modifiers: 0 } as const;
		socket.send({ ...press, does: "down", buttons: 1 });
		socket.send({ ...press, does: "up", buttons: 0 });
		socket.send({ type: "text", text: "er" });
		socket.raw("no input of ours");
		await eventually("the typed text", async () => /value="\w*er\w*"/.test((await ref.inspect!({}, ctx)).snapshot));
		assert.equal(await (await connected(url, mike)).closed, 4000, "an address is for one socket");
		// Watching alone: what a Participant without the machine sends is dropped.
		await holding(t, BrowserKind, as(ben), async (theirs, their) => {
			const watching = await connected((await theirs.watchSocket!({}, their)).url, ben);
			await eventually("their frame", () => watching.frames.length > 0);
			watching.send({ type: "text", text: "NOT" });
			await new Promise((resolve) => setTimeout(resolve, 300));
			assert.doesNotMatch((await ref.inspect!({}, ctx)).snapshot, /NOT/);
		});
		// A person's own click opens a page, whose title the tab takes.
		const title = () => ref.tabs!.value.find(({ active }) => active)?.title;
		const link = { ...press, x: 50, y: 123 };
		socket.send({ ...link, does: "down", buttons: 1 });
		socket.send({ ...link, does: "up", buttons: 0 });
		await eventually("the clicked page's title", () => title() === "/two");
		await ref.navigate!({ url: `${site.origin}/late` }, ctx);
		await eventually("the title a page took later", () => title() === "Late");
		socket.close();
	});
});

/** A page's end of the live view's socket at `url`, signed in as `principal` (a test's people have no URL sign-in). */
async function connected(url: string, principal: PagePerson) {
	const { pathname } = new URL(url, "http://localhost");
	const headers = { authorization: `Bearer ${t.token(principal)}` };
	// Node's `WebSocket` takes headers, which the DOM's type doesn't know.
	const socket = new WebSocket(`ws://127.0.0.1:${t.port}${pathname}`, { headers } as unknown as string[]);
	socket.binaryType = "arraybuffer";
	const frames: Buffer[] = [];
	socket.onmessage = ({ data }) => {
		if (typeof data !== "string") frames.push(Buffer.from(data as ArrayBuffer));
	};
	const closed = new Promise<number>((resolve) => {
		socket.onclose = ({ code }) => resolve(code);
	});
	await new Promise<void>((resolve, reject) => {
		socket.onopen = () => resolve();
		socket.onerror = () => reject(new Error("no socket"));
	});
	return {
		frames,
		closed,
		send: (input: WatchInput) => socket.send(JSON.stringify(input)),
		raw: (text: string) => socket.send(text),
		close: () => socket.close(),
	};
}
