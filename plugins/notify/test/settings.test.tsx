// The Settings part and the make form on page stand-ins: what each service shows and writes, what a reader may not
// change, and how refusals and failed tests read.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	invalid,
	type PersonId,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { ComposerParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import {
	type ChannelChange,
	type ChannelSettings,
	DEFAULT_SETTINGS,
	type Delivery,
	type Device,
	PushKind,
	type Service,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { Viewing } from "../own.ts";
import notifyWeb from "../web.tsx";

const pi = ids.workspace("pi");
const channel = ids.thing("c1", PushKind);
const SENT: Delivery = { at: Date.UTC(2026, 11, 23) as EpochMs, event: "test", outcome: "sent", status: 200 };

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** The channel's Settings face, its server played here. */
async function settingsOf(service: Service, options: { ticks?: readonly string[]; ready?: boolean } = {}) {
	const settings = standInValue<ChannelSettings>(DEFAULT_SETTINGS);
	const ready = standInValue(options.ready ?? true);
	const keySaved = standInValue<boolean>(false);
	const last = standInValue<Delivery | null>(null);
	const devices = standInValue<Device[]>([]);
	const changes: ChannelChange[] = [];
	const keys: { token: string; user?: string | undefined }[] = [];
	const answers = { test: SENT, refuseKeys: false };
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{ thing: channel, kind: PushKind.name, name: "Alerts", ticks: [...(options.ticks ?? ["read", "edit"])] },
				],
			},
			serve: [
				standIn(PushKind, ({ self }) => ({
					service: () => standInValue(service).watch(self),
					destination: () => standInValue(service === "webhook" ? "hook.example" : service).watch(self),
					ready: () => ready.watch(self),
					keySaved: () => keySaved.watch(self),
					settings: () => settings.watch(self),
					last: () => last.watch(self),
					address: () => standInValue(service === "webhook" ? "https://hook.example/secret" : "").watch(self),
					devices: () => devices.watch(self),
					vapidKey: () => standInValue("BKey").watch(self),
					configure: async (change) => {
						changes.push(change);
						settings.set({ ...settings.value, ...change });
						return settings.value;
					},
					setKeys: async (given) => {
						if (answers.refuseKeys) throw invalid("args", "no", { message: messages.message("badKeys") });
						keys.push(given);
						ready.set(true);
						keySaved.set(given.token !== "");
						return null;
					},
					test: async () => {
						last.set(answers.test);
						return answers.test;
					},
					addDevice: async () => {
						throw new Error("not in this test");
					},
					removeDevice: async ({ id }) => {
						devices.set(devices.value.filter((device) => device.id !== id));
						return null;
					},
					send: async () => ({ outcome: "sent" }),
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.notify", facet: notifyWeb }],
			address: `/w/${pi}/t/${channel}/settings`,
		},
		context,
	);
	page.render(<Page />);
	await waitFor(() => assert.ok(document.querySelector("[data-notify-settings]") !== null, "the Settings part"));
	return { page, settings, ready, last, devices, changes, keys, answers };
}

it("writes one field for each control, and shows quiet hours' own once they are on", async () => {
	const { page, changes } = await settingsOf("webhook");
	await page.screen.findByText("https://hook.example/secret");
	await page.user.click(await page.screen.findByRole("switch", { name: /A run finishes/ }));
	await waitFor(() => assert.deepEqual(changes, [{ completed: false }]));
	assert.ok(page.screen.queryByText("Time zone") === null);
	await page.user.click(await page.screen.findByRole("switch", { name: /Quiet hours/ }));
	await page.screen.findByText("Time zone");
	const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
	assert.deepEqual(changes[1], { quiet: { ...DEFAULT_SETTINGS.quiet, on: true, timeZone } });
	assert.deepEqual(page.errors, []);
});

it("shows a reader what it does, with nothing to press and no address", async () => {
	const { page, changes } = await settingsOf("webhook", { ticks: ["read"] });
	await page.screen.findByText("hook.example");
	assert.ok(page.screen.queryByText("https://hook.example/secret") === null);
	assert.ok(page.screen.queryByText("Send a test notification") === null);
	const written = page.screen.queryAllByRole("switch");
	for (const row of written) if (!row.hasAttribute("disabled")) await page.user.click(row);
	assert.deepEqual(changes, []);
});

it("offers reminders and a shortest run, and keeps an optional signing secret out of sight", async () => {
	const { page, changes, keys } = await settingsOf("webhook");
	await page.user.click(await page.screen.findByRole("combobox", { name: /Remind me while it waits/ }));
	await page.user.click(await page.screen.findByRole("option", { name: "Every 15 minutes" }));
	await page.user.click(await page.screen.findByRole("combobox", { name: /Skip short runs/ }));
	await page.user.click(await page.screen.findByRole("option", { name: "Under 5 minutes" }));
	await waitFor(() => assert.deepEqual(changes, [{ remindMinutes: 15 }, { minRunSeconds: 300 }]));
	await page.user.click(await page.screen.findByText("Add a signing secret"));
	const input = await page.screen.findByLabelText<HTMLInputElement>("Signing secret");
	assert.equal(input.type, "password");
	await page.user.type(input, "s3cret");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await page.user.click(await page.screen.findByText("Remove"));
	await page.screen.findByText("Add a signing secret");
	assert.deepEqual(keys, [{ token: "s3cret" }, { token: "" }]);
	assert.deepEqual(page.errors, []);
});

it("says how a test went", async () => {
	const { page, answers } = await settingsOf("webhook");
	await page.user.click(await page.screen.findByText("Send a test notification"));
	await page.screen.findByText("Test sent. It should arrive in a few seconds.");
	answers.test = { ...SENT, outcome: "refused", status: 403 };
	await page.user.click(await page.screen.findByText("Send a test notification"));
	await page.screen.findByText("The test wasn't delivered: Refused (HTTP 403).");
});

it("takes Pushover's keys masked, says why they were refused, and forgets them once saved", async () => {
	const { page, keys, answers } = await settingsOf("pushover", { ready: false });
	const token = await page.screen.findByLabelText<HTMLInputElement>(/Application token/);
	const user = await page.screen.findByLabelText<HTMLInputElement>(/User or group key/);
	assert.equal(token.type, "password");
	await page.user.type(token, "app-token");
	await page.user.type(user, "user-key");
	answers.refuseKeys = true;
	await page.user.click(await page.screen.findByRole("button", { name: "Save keys" }));
	await page.screen.findByText(/Pushover keys are 30 letters and digits/);
	answers.refuseKeys = false;
	await page.user.click(await page.screen.findByRole("button", { name: "Save keys" }));
	await page.screen.findByText("Saved");
	assert.deepEqual(keys, [{ token: "app-token", user: "user-key" }]);
	assert.ok(!document.body.innerHTML.includes("app-token"));
	await page.user.click(await page.screen.findByText("Replace keys"));
	assert.equal((await page.screen.findByLabelText<HTMLInputElement>(/Application token/)).value, "");
});

it("lists devices, removes one, and says when this browser can't be one", async () => {
	const { page, devices } = await settingsOf("webpush");
	const person = "p1" as PersonId;
	devices.set([{ id: "d1", label: "Chrome on Android", person, addedAt: SENT.at }]);
	await page.screen.findByText("Chrome on Android");
	// jsdom has no push: what a browser on a plain http address says too.
	await page.user.click(await page.screen.findByText("Add this device"));
	await page.screen.findByText(/This browser can't get push notifications here/);
	await page.user.click(await page.screen.findByRole("button", { name: "Remove: Chrome on Android" }));
	await page.screen.findByText("No devices yet");
	assert.deepEqual(page.errors, []);
});

/** What a session's composer draws under its frame: the coding app shows no header parts, so this is where it must be. */
function UnderComposer({ session }: { session: SessionId }) {
	const parts = [...(useRegistry(ComposerParts)?.values() ?? [])];
	return parts.map(({ value }) =>
		value.slot === "below" ? (
			<value.component focus={() => {}} insert={() => {}} key={value.part} where={{ workspace: pi, session }} />
		) : null,
	);
}

it("says that its person looks at a session, from under the session's composer and drawing nothing", async () => {
	const session = ids.session("s1");
	const seen: SessionId[] = [];
	page = await pageStandIns(
		{
			tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root", things: [] },
			serve: [
				{
					serve: (host) =>
						host.serve(
							Viewing,
							({ session }) => {
								seen.push(session);
								return { seen: constant(true) };
							},
							{ admit: () => constant(allow({ person: ids.person("mike") })) },
						),
				},
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.notify", facet: notifyWeb }],
			address: `/w/${pi}`,
		},
		context,
	);
	page.render(
		<div data-under="">
			<UnderComposer session={session} />
		</div>,
	);
	await waitFor(() => assert.deepEqual(seen, [session]));
	assert.equal(document.querySelector("[data-under]")?.innerHTML, "");
});
