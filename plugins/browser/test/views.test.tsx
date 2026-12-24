import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandIn,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { type MakeState, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import {
	type BrowserInput,
	BrowserKind,
	type BrowserStatus,
	BrowserView,
	type DisplayInput,
	DisplayKind,
	DisplayView,
	type Tab,
} from "../contract.ts";
import { DisplayDraft } from "../own.ts";

const pi = ids.workspace("pi");
const browser = ids.thing("b1", BrowserKind);
const display = ids.thing("d1", DisplayKind);
const refusal = (key: string) => ({ namespace: "rcarmo.browser", key, params: [] });
const TABS: readonly Tab[] = [
	{ tab: "t1", url: "https://shop.example/", title: "Shop", active: false, loading: false, notice: null },
	{
		tab: "t2",
		url: "https://news.example/today",
		title: "News",
		active: true,
		loading: true,
		notice: { kind: "question", text: "Leave?" },
	},
];

let page: PageStandIns;
let status: ReturnType<typeof standInValue<BrowserStatus>>;
let problem: ReturnType<typeof standInValue<string | null>>;
let refusing: string | undefined;
/** The calls the browser and the draft got, with what they were given. */
let calls: [string, unknown][];

/** Records a call, or refuses it with the plugin's words while `refusing` says so. */
async function said<T>(name: string, input: unknown, answer: T): Promise<T> {
	calls.push([name, input]);
	if (refusing !== undefined) throw invalid("args", `browser: ${refusing}`, { message: refusal(refusing) });
	return answer;
}

async function agentsOwn(): Promise<never> {
	throw new Error("only agents call this");
}

const DRAFT: StandIn = {
	serve: (host) => {
		const serve = () => ({
			stagePassword: (input: { password: string }) => said("stagePassword", input, { handle: "h1" }),
		});
		host.serve(DisplayDraft, serve, { admit: () => constant(allow({})) });
	},
};

beforeEach(() => {
	status = standInValue<BrowserStatus>("running");
	problem = standInValue<string | null>(null);
	refusing = undefined;
	calls = [];
});
afterEach(() => page?.close(context));

async function opened(address: string, ticks: { browser?: string[]; display?: string[] } = {}): Promise<void> {
	const at = { tab: "t2", url: "https://news.example/today", title: "News", notices: [] };
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{ thing: browser, kind: BrowserKind.name, name: "Shop", ticks: ticks.browser ?? ["read", "control"] },
					{ thing: display, kind: DisplayKind.name, name: "Desk", ticks: ticks.display ?? ["read", "control"] },
				],
			},
			serve: [
				standIn(BrowserKind, ({ self }) => ({
					home: () => constant("https://shop.example/"),
					status: () => status.watch(self),
					problem: () => problem.watch(self),
					tabs: () => constant([...TABS]),
					// No live view here: the page is told so once, and does not ask again.
					watchSocket: async () => {
						throw invalid("args", "browser: no sign-in", { message: refusal("noSignIn") });
					},
					start: () => said("start", {}, null),
					stop: () => said("stop", {}, null),
					openTab: (input) => said("openTab", input, at),
					closeTab: (input) => said("closeTab", input, null),
					showTab: (input) => said("showTab", input, at),
					navigate: (input) => said("navigate", input, at),
					travel: (input) => said("travel", input, at),
					// The agents' own: no view calls them.
					inspect: agentsOwn,
					waitFor: agentsOwn,
					console: agentsOwn,
					screenshot: agentsOwn,
					click: agentsOwn,
					hover: agentsOwn,
					type: agentsOwn,
					press: agentsOwn,
				})),
				standIn(DisplayKind, () => ({
					address: () => constant({ host: "fe80::1", port: 5901 }),
					hasPassword: () => constant(true),
					screenSocket: async () => {
						throw invalid("args", "browser: no sign-in", { message: refusal("noSignIn") });
					},
				})),
				DRAFT,
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			// noVNC looks at the page's globals as it loads: the facet comes once there is a page.
			facets: [{ name: "rcarmo.browser", facet: (await import("../web.tsx")).default }],
			address,
		},
		context,
	);
}

function Page() {
	return <PageView current page={usePageView()} />;
}

const at = (thing: string, view: string) => `/w/${pi}/t/${thing}?view=${view}`;
const button = (name: string) => page.screen.findByRole("button", { name });
const missing = (selector: string) => document.querySelector(selector) === null;

it("starts a stopped browser, and says why it ended or did not start", async () => {
	status.set("stopped");
	problem.set("Chromium went away");
	await opened(at(browser, BrowserView));
	page.render(<Page />);
	await page.screen.findByText("This browser is not running.");
	await page.screen.findByText("Chromium went away");
	problem.set(null);
	refusing = "noChromium";
	await page.user.click(await button("Start browser"));
	await page.screen.findByText(/No Chromium or Chrome was found/);
	assert.deepEqual(calls, [["start", {}]]);
	page.behavior.setTicks(browser, ["read"]);
	await waitFor(() => assert.ok(missing("[data-browser-start]")));
});

it("drives its tabs and address with Control", async () => {
	await opened(at(browser, BrowserView));
	page.render(<Page />);
	const address = (await page.screen.findByRole("textbox", { name: "Address" })) as HTMLInputElement;
	assert.equal(address.value, "https://news.example/today", "the shown tab's");
	assert.equal(document.querySelector("[data-browser-tab=active]")?.textContent, "News");
	await page.screen.findByText("Watching needs a sign-in.");
	await page.screen.findByText('The page asked "Leave?" and was answered with Cancel.');
	await page.user.click(await button("Shop"));
	await page.user.click(await button("Close Shop"));
	await page.user.click(await button("New tab"));
	await page.user.click(await button("Back"));
	await page.user.clear(address);
	await page.user.type(address, "two words{Enter}");
	assert.equal(address.getAttribute("aria-invalid"), "true", "no address, so nowhere to go");
	await page.user.clear(address);
	await page.user.type(address, "localhost:3000/a{Enter}");
	await waitFor(() => assert.equal(calls.length, 5));
	assert.deepEqual(calls, [
		["showTab", { tab: "t1" }],
		["closeTab", { tab: "t1" }],
		["openTab", {}],
		["travel", { to: "back" }],
		["navigate", { url: "http://localhost:3000/a" }],
	]);
	refusing = "noHistory";
	await page.user.click(await button("Forward"));
	await page.screen.findByText("There is no page to go to.");
});

it("gives a watcher the picture and nothing to press", async () => {
	await opened(at(browser, BrowserView), { browser: ["read"] });
	page.render(<Page />);
	await page.screen.findByText(/^Watching\. You need the Control permission/);
	for (const part of ["address", "stop", "new-tab", "close-tab"]) assert.ok(missing(`[data-browser-${part}]`), part);
	const tab = document.querySelector<HTMLButtonElement>("[data-browser-tab=active]");
	assert.equal(tab?.disabled, true);
	assert.equal(document.querySelector<HTMLTextAreaElement>("[data-browser-input]")?.readOnly, true);
});

it("says why a display did not open, and has its switch only with Control", async () => {
	await opened(at(display, DisplayView));
	page.render(<Page />);
	await page.screen.findByText("Watching needs a sign-in.");
	await page.screen.findByText("[fe80::1]:5901");
	assert.equal((await page.screen.findByRole("switch", { name: "Control" })).getAttribute("aria-checked"), "false");
	await button("Connect again");
	page.behavior.setTicks(display, ["read"]);
	await waitFor(() => assert.ok(missing("[data-display-control]")));
	await page.screen.findByText(/^Watching\. You need the Control permission/);
});

it("makes a browser from an address as typed", async () => {
	await opened(`/w/${pi}`);
	const { BrowserMake } = await import("../make-forms.tsx");
	const state: { now?: MakeState<BrowserInput> } = {};
	page.render(
		<BrowserMake
			blocked={false}
			onState={(next) => void Object.assign(state, { now: next })}
			prefill={undefined}
			workspace={pi}
		/>,
	);
	const field = await page.screen.findByRole("textbox", { name: "Home page" });
	await waitFor(() => assert.equal(state.now?.kind, "missing"));
	await page.user.type(field, "example.com");
	const made = { kind: "ready", input: { home: "https://example.com" }, name: "Browser: example.com" };
	await waitFor(() => assert.deepEqual(state.now, made));
});

it("stages a display's password and makes with its handle alone", async () => {
	await opened(`/w/${pi}`);
	const { DisplayMake } = await import("../make-forms.tsx");
	const state: { now?: MakeState<DisplayInput> } = {};
	page.render(
		<DisplayMake
			blocked={false}
			onState={(next) => void Object.assign(state, { now: next })}
			prefill={undefined}
			workspace={pi}
		/>,
	);
	await page.user.type(await page.screen.findByRole("textbox", { name: "VNC host" }), "desk.local");
	const address = { host: "desk.local", port: 5900 };
	await waitFor(() => assert.deepEqual(state.now, { kind: "ready", input: { address }, name: "Display: desk.local" }));
	await page.user.type(page.screen.getByLabelText("Password"), "secret");
	assert.equal(state.now?.kind, "waiting", "not before the password is staged");
	await waitFor(() => {
		assert.deepEqual(state.now, { kind: "ready", input: { address, password: "h1" }, name: "Display: desk.local" });
	});
	assert.deepEqual(calls, [["stagePassword", { password: "secret" }]]);
	await page.user.type(page.screen.getByRole("textbox", { name: "Port" }), "70000");
	await waitFor(() => assert.equal(state.now?.kind, "missing"));
});
