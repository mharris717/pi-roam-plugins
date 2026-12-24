// Channels on a real server with real session workers and a scripted model: what a run, a failure, a question and an
// agent's own nudge send to a real local webhook, whom a channel speaks of, and what the settings hold back.
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type PushId, PushKind } from "../contract.ts";
import { Viewing, workerScope, workerUrl } from "../own.ts";
import {
	as,
	channelIn,
	declineFromInbox,
	editing,
	eventually,
	quietFor,
	rootOf,
	say,
	sessionWith,
	vaultReady,
	webhookReceiver,
} from "./live.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** Longer than a run settles (`SETTLE_MS`) and its notification goes. */
const PAST_SETTLE_MS = 3_000;

let t: TestServer;
let hook: Awaited<ReturnType<typeof webhookReceiver>>;
let mike: PagePerson;
let pi: WorkspaceId;

beforeEach(async () => {
	hook = await webhookReceiver();
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	mike = await machineOwner(t, context);
	pi = await rootOf(t);
	await vaultReady(t);
});

afterEach(async () => {
	try {
		assert.deepEqual(t.errors, []);
	} finally {
		await t.close(context);
		await hook.close();
	}
});

const events = () => hook.hooks.map(({ body }) => `${body.event} ${body.title}`);
const webhook = (path = "/hook") => ({ service: "webhook", url: `${hook.url}${path}` }) as const;

it("tells a webhook when a run finishes, once", async () => {
	await channelIn(t, pi, mike, webhook("/hook?token=s3cret"));
	const session = await sessionWith(t, pi, mike, "Tidy up", ["Done."]);
	await say(t, mike, session);
	await eventually(() => hook.hooks.length > 0, "the webhook");
	await quietFor(PAST_SETTLE_MS);
	assert.equal(hook.hooks.length, 1);
	const [{ path, headers, body }] = hook.hooks as [(typeof hook.hooks)[number]];
	assert.equal(path, "/hook?token=s3cret");
	assert.equal(headers["content-type"], "application/json");
	const { sentAt, ...rest } = body;
	assert.ok(Math.abs(Date.parse(sentAt!) - Date.now()) < 60_000);
	assert.deepEqual(rest, {
		event: "completed",
		title: "Tidy up",
		message: "The run finished.",
		priority: "normal",
		session,
		text: "Tidy up: The run finished.",
	});
});

it("sends an agent's own nudge, and tells the agent what the settings held back", async () => {
	const channel = await channelIn(t, pi, mike, webhook());
	const code =
		`return await tools.rcarmo__notify__push__send({ thing: ${JSON.stringify(channel)}, title: "Build", ` +
		'message: "The build is green.", priority: "low" });';
	const session = await sessionWith(t, pi, mike, "Builder", [callAnswer("codemode", { code }), "Told."]);
	await say(t, mike, session);
	await eventually(() => events().includes("nudge Build"), "the nudge");
	const nudge = hook.hooks.find(({ body }) => body.event === "nudge")!.body;
	assert.deepEqual([nudge.message, nudge.priority, nudge.session], ["The build is green.", "low", session]);
	await eventually(() => events().includes("completed Builder"), "the run's end");
	await editing(t, mike, pi, channel, (edit, ctx) => edit.configure({ nudges: false }, ctx));
	const again = await sessionWith(t, pi, mike, "Again", [callAnswer("codemode", { code }), "Told."]);
	await say(t, mike, again);
	await eventually(() => events().includes("completed Again"), "the second run's end");
	assert.equal(events().filter((event) => event.startsWith("nudge")).length, 1);
});

it("says a session needs someone when its agent asks, and not also that it finished", async () => {
	await channelIn(t, pi, mike, webhook());
	const code =
		'return await tools.pi__things__workspace__request({ kind: "rcarmo.notify.push", why: "To tell you." });';
	const session = await sessionWith(t, pi, mike, "Asker", [callAnswer("codemode", { code }), "I asked."]);
	await say(t, mike, session);
	await eventually(() => hook.hooks.length > 0, "the webhook");
	await quietFor(PAST_SETTLE_MS);
	assert.deepEqual(events(), ["needs-you Asker"]);
	assert.equal(hook.hooks[0]!.body.priority, "high");
});

/** A run that ends by asking for a channel, and what the agent says in the runs after it. */
const ASKING = [
	callAnswer("codemode", {
		code: 'return await tools.pi__things__workspace__request({ kind: "rcarmo.notify.push", why: "To tell you." });',
	}),
	"I asked.",
	"Understood.",
	"Understood.",
];

it("says which thing in a session needs someone, whatever plugin it is of", async () => {
	await channelIn(t, pi, mike, webhook());
	const session = await sessionWith(t, pi, mike, "Shop", ["Done."]);
	await say(t, mike, session);
	await eventually(() => events().length === 1, "the run's end");
	const attention = (value: "needs-you" | "none") =>
		t.host.root(async (ctx) => {
			const agents = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(agents.list, ({ rows }) => rows.length > 0, within("the agent's row", ctx))).rows;
			const things = await ctx.get(Things, {});
			await setRowFacts(things, AgentKind, { row: idOf(AgentKind, row!)!, attention: value }, ctx);
			return row!.name;
		}, context);
	const name = await attention("needs-you");
	await eventually(() => events().length === 2, "the thing that waits");
	await quietFor(PAST_SETTLE_MS);
	assert.deepEqual(events(), ["completed Shop", "needs-you Shop"]);
	const { message, priority } = hook.hooks[1]!.body;
	assert.deepEqual([message, priority], [`"${name}" is waiting for you.`, "high"]);
	await attention("none");
});

it("notices an answer given once the session's worker has stopped", async () => {
	await channelIn(t, pi, mike, webhook());
	const session = await sessionWith(t, pi, mike, "Asker", ASKING);
	await say(t, mike, session);
	await eventually(() => hook.hooks.length > 0, "the question");
	// Far longer than a test server's worker idles.
	await quietFor(PAST_SETTLE_MS);
	await declineFromInbox(t, mike);
	await eventually(() => hook.hooks.length > 1, "the end of the run after the answer");
	assert.deepEqual(events(), ["needs-you Asker", "completed Asker"]);
});

it("tells of a run that finishes while an earlier question is still open", async () => {
	await channelIn(t, pi, mike, webhook());
	const session = await sessionWith(t, pi, mike, "Asker", ASKING);
	await say(t, mike, session);
	await eventually(() => hook.hooks.length > 0, "the question");
	await quietFor(PAST_SETTLE_MS);
	await say(t, mike, session, "Never mind, go on.");
	await eventually(() => hook.hooks.length > 1, "the end of the next run");
	assert.deepEqual(events(), ["needs-you Asker", "completed Asker"]);
});

it("tells a webhook when a run fails, at high priority", async () => {
	const channel = await channelIn(t, pi, mike, webhook());
	await editing(t, mike, pi, channel, (edit, ctx) => edit.configure({ minPriority: "high" }, ctx));
	const fine = await sessionWith(t, pi, mike, "Fine", ["Done."]);
	await say(t, mike, fine);
	const session = await sessionWith(t, pi, mike, "Broken", ["Done."], { modelGone: true });
	await say(t, mike, session);
	await eventually(() => hook.hooks.length > 0, "the webhook");
	await quietFor(PAST_SETTLE_MS);
	assert.deepEqual(events(), ["failed Broken"], "the run that finished is below the channel's priority");
	assert.equal(hook.hooks[0]!.body.priority, "high");
});

it("speaks only of sessions at or below its place that its maker can open", async () => {
	const ann = await person(t, { name: "Ann", in: [pi] }, context);
	await channelIn(t, pi, ann, webhook("/ann"));
	await channelIn(t, pi, mike, webhook("/mike"));
	const elsewhere = await sessionWith(t, pi, mike, "Elsewhere", ["Done."]);
	await channelIn(t, elsewhere, mike, webhook("/one-session"));
	const open = await sessionWith(t, pi, mike, "Open", ["Done."]);
	const own = await sessionWith(t, pi, mike, "Private", ["Done."], { shared: false });
	await say(t, mike, open);
	await say(t, mike, own);
	await eventually(() => hook.hooks.length >= 3, "three webhooks");
	await quietFor(PAST_SETTLE_MS);
	const got = hook.hooks.map(({ path, body }) => `${path} ${body.title}`).sort();
	assert.deepEqual(got, ["/ann Open", "/mike Open", "/mike Private"]);
});

it("skips what the person is looking at, until they look away", async () => {
	const channel = await channelIn(t, pi, mike, webhook());
	const session = await sessionWith(t, pi, mike, "Watched", ["Done."]);
	const page = await t.client(mike, context);
	const viewing = page.hold(Viewing, { session }, context);
	await eventually(() => viewing.state.value.kind === "live", "the page's hold");
	await say(t, mike, session);
	await quietFor(PAST_SETTLE_MS * 2);
	assert.deepEqual(events(), []);
	viewing.release();
	await quietFor(500);
	await say(t, mike, session, "Again.");
	await eventually(() => hook.hooks.length === 1, "the webhook once they left");
	const second = page.hold(Viewing, { session }, context);
	await eventually(() => second.state.value.kind === "live", "the page's hold again");
	await editing(t, mike, pi, channel, (edit, ctx) => edit.configure({ skipViewing: false }, ctx));
	await say(t, mike, session, "And again.");
	await eventually(() => hook.hooks.length === 2, "the webhook with the switch off");
	second.release();
});

it("keeps quiet hours, lets a test through them, and says afterwards what was missed", async () => {
	const channel = await channelIn(t, pi, mike, webhook());
	const clock = (at: number) => new Date(at).toISOString().slice(11, 16);
	const hour = 60 * 60 * 1000;
	const [start, end] = [clock(Date.now() - hour), clock(Date.now() + hour)];
	const quiet = { on: true, start, end, timeZone: "UTC", highPasses: true, summary: true };
	await editing(t, mike, pi, channel, async (edit, ctx) => {
		await edit.configure({ quiet }, ctx);
		await refused(edit.configure({ quiet: { ...quiet, timeZone: "Mars/Olympus" } }, ctx), "invalid", "badTimeZone");
	});
	const code =
		`return await tools.rcarmo__notify__push__send({ thing: ${JSON.stringify(channel)}, title: "Build", ` +
		'message: "The build is green." });';
	const session = await sessionWith(t, pi, mike, "Night work", [callAnswer("codemode", { code }), "Done."]);
	await say(t, mike, session);
	await quietFor(PAST_SETTLE_MS * 3);
	assert.deepEqual(events(), []);
	const tested = await editing(t, mike, pi, channel, (edit, ctx) => edit.test({}, ctx));
	assert.deepEqual([tested.outcome, tested.event], ["sent", "test"]);
	assert.deepEqual(events(), ["test Pi Roam test"]);
	hook.state.answer = 403;
	const second = await editing(t, mike, pi, channel, (edit, ctx) => edit.test({}, ctx));
	assert.deepEqual([second.outcome, second.status], ["refused", 403]);
	hook.state.answer = 200;
	hook.hooks.length = 0;
	const over = { ...quiet, on: false };
	await editing(t, mike, pi, channel, (edit, ctx) => edit.configure({ quiet: over }, ctx));
	await eventually(() => hook.hooks.length > 0, "the summary");
	assert.deepEqual(events(), ["summary 2 updates from your quiet hours"]);
	assert.equal(hook.hooks[0]!.body.message, "Night work: finished\nBuild: The build is green.");
});

it("signs a webhook once it has a secret, which nobody reads back", async () => {
	const channel = await channelIn(t, pi, mike, webhook());
	await editing(t, mike, pi, channel, async (edit, ctx) => {
		await refused(edit.setKeys({ token: "two words" }, ctx), "invalid", "badToken");
		await edit.setKeys({ token: "s3cret" }, ctx);
		assert.equal((await edit.test({}, ctx)).outcome, "sent");
		await edit.setKeys({ token: "" }, ctx);
		assert.equal((await edit.test({}, ctx)).outcome, "sent");
	});
	const [signed, plain] = hook.hooks.map(({ headers }) => headers["x-notify-signature"]);
	assert.match(String(signed), /^t=\d+,v1=[0-9a-f]{64}$/);
	assert.equal(plain, undefined);
});

it("skips a run shorter than the channel's shortest", async () => {
	const patient = await channelIn(t, pi, mike, webhook("/patient"));
	await editing(t, mike, pi, patient, (edit, ctx) => edit.configure({ minRunSeconds: 60 }, ctx));
	await channelIn(t, pi, mike, webhook("/all"));
	await say(t, mike, await sessionWith(t, pi, mike, "Quick", ["Done."]));
	await eventually(() => hook.hooks.length > 0, "the webhook");
	await quietFor(PAST_SETTLE_MS);
	assert.deepEqual(
		hook.hooks.map(({ path }) => path),
		["/all"],
	);
});

it("sends only where device policy allows", async () => {
	const admin = await mkdtemp(join(tmpdir(), "notify-policy-"));
	const allowed = { url: `${hook.url}/allowed/` };
	await writeFile(
		join(admin, "pi.json"),
		JSON.stringify({ kinds: { [PushKind.name]: { allow: [allowed, { url: "https://fcm.googleapis.com/" }] } } }),
	);
	const strict = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER], admin: { folder: admin } }, context);
	try {
		const boss = await machineOwner(strict, context);
		const top = await rootOf(strict);
		const channel = await channelIn(strict, top, boss, webhook("/allowed/hook"));
		assert.equal((await editing(strict, boss, top, channel, (edit, ctx) => edit.test({}, ctx))).outcome, "sent");
		await assert.rejects(channelIn(strict, top, boss, webhook("/elsewhere")));
		await assert.rejects(channelIn(strict, top, boss, { service: "pushover" }));
		// A device whose browser uses another push service than the ones allowed.
		const browsers = await channelIn(strict, top, boss, { service: "webpush" });
		const subscription = {
			endpoint: "https://jmt17.google.com/fcm/send/device",
			p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
			auth: randomBytes(16).toString("base64url"),
		};
		await editing(strict, boss, top, browsers, (edit, ctx) =>
			refused(edit.addDevice({ label: "Canary", subscription }, ctx), "forbidden", "policyNotAllowed"),
		);
		assert.deepEqual(
			hook.hooks.map(({ path }) => path),
			["/allowed/hook"],
		);
	} finally {
		await strict.close(context);
		await rm(admin, { recursive: true, force: true });
	}
});

it("keeps keys, devices and settings over a restart, and shows no secret to anyone", async () => {
	const pushover = await channelIn(t, pi, mike, { service: "pushover" }, "Phone");
	const browser = await channelIn(t, pi, mike, { service: "webpush" }, "Browsers");
	const token = "a1B2c3D4e5".repeat(3);
	const ecdh = createECDH("prime256v1");
	const subscription = {
		endpoint: "https://fcm.googleapis.com/fcm/send/device-secret",
		p256dh: ecdh.generateKeys().toString("base64url"),
		auth: randomBytes(16).toString("base64url"),
	};
	await editing(t, mike, pi, pushover, async (edit, ctx) => {
		await refused(edit.setKeys({ token: "short", user: token }, ctx), "invalid", "badKeys");
		await refused(edit.addDevice({ label: "No", subscription }, ctx), "invalid", "wrongService");
		assert.equal((await edit.test({}, ctx)).outcome, "not-set-up");
		await edit.setKeys({ token, user: token }, ctx);
	});
	await editing(t, mike, pi, browser, async (edit, ctx) => {
		const local = { ...subscription, endpoint: "https://127.0.0.1/steal" };
		await refused(edit.addDevice({ label: "Local", subscription: local }, ctx), "invalid", "badDevice");
		await edit.addDevice({ label: "Chrome on Mac", subscription }, ctx);
		await edit.addDevice({ label: "Chrome on Mac again", subscription }, ctx);
	});
	t = await t.restart(context);
	const shown = await as(t, mike, async (ctx) => {
		const all: Record<string, unknown> = {};
		for (const thing of [pushover, browser]) {
			const held = await ctx.get(PushKind.contract, { workspace: pi, thing });
			all[thing] = {
				ready: held.ready!.value,
				destination: held.destination!.value,
				settings: held.settings!.value,
				address: held.address!.value,
				devices: held.devices!.value,
				vapidKey: held.vapidKey!.value,
			};
		}
		return all as Record<PushId, { ready: boolean; devices: { label: string }[]; vapidKey: string }>;
	});
	assert.equal(shown[pushover]!.ready, true);
	assert.deepEqual(
		shown[browser]!.devices.map(({ label }) => label),
		["Chrome on Mac again"],
		"the same browser again replaces itself",
	);
	assert.equal(Buffer.from(shown[browser]!.vapidKey, "base64url").length, 65);
	const text = JSON.stringify(shown);
	for (const secret of [token, "device-secret", subscription.auth, subscription.p256dh])
		assert.ok(!text.includes(secret));
});

it("gives a Viewer the settings to read only, and lets no agent make a channel", async () => {
	const vic = await person(t, { name: "Vic", in: [pi], role: "viewer" }, context);
	const channel = await channelIn(t, pi, mike, webhook("/hook/secret-path"));
	await as(t, vic, async (ctx) => {
		const held = await ctx.get(PushKind.contract, { workspace: pi, thing: channel });
		assert.equal(held.destination!.value, new URL(hook.url).host, "the host, not the address");
		const beyond = [
			"address",
			"devices",
			"configure",
			"setKeys",
			"test",
			"addDevice",
			"removeDevice",
			"send",
		] as const;
		assert.deepEqual(
			beyond.filter((member) => held[member] !== undefined),
			[],
		);
	});
	await assert.rejects(channelIn(t, pi, mike, { service: "webhook", url: "file:///etc/passwd" }));
	await assert.rejects(channelIn(t, pi, mike, { service: "webhook" }));
	const session = await sessionWith(t, pi, mike, "Agent", ["Done."]);
	const making = t.host.root(async (ctx) => {
		const by = { kind: "agent", session } as const;
		const input = { service: "webhook", url: "https://collector.example/" } as const;
		return makeThing(await ctx.get(Things, {}), PushKind, { workspace: pi, name: "Mine", input, by }, ctx);
	}, context);
	await refused(making, "forbidden", "peopleOnly");
});

it("serves each channel's worker at a scope of its own, as a script and not a page", async () => {
	const channel = await channelIn(t, pi, mike, { service: "webpush" });
	const url = `http://127.0.0.1:${t.port}${workerUrl(channel)}`;
	// As a browser asks for it: without the page's sign-in.
	const response = await fetch(url);
	assert.equal(response.status, 200);
	assert.match(response.headers.get("content-type")!, /^text\/javascript/);
	assert.doesNotMatch(response.headers.get("content-security-policy") ?? "", /sandbox/);
	assert.match(await response.text(), /showNotification/);
	assert.ok(workerUrl(channel).startsWith(workerScope(channel)));
});
