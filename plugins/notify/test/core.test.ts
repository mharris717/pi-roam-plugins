// The parts that decide, encrypt and send, each alone: quiet hours, the moments told, Web Push's own standard and the
// requests each service gets.
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";
import { it, mock } from "node:test";
import { runInNewContext } from "node:vm";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import type { CommitChange } from "@earendil-works/pi-roam/v1/worker";
import { type ChannelSettings, DEFAULT_SETTINGS, type PushId } from "../contract.ts";
import {
	type Note,
	PUSHOVER_URL,
	SIGNATURE_HEADER,
	sendNtfy,
	sendPushover,
	sendWebhook,
	sendWebPush,
} from "../deliver.ts";
import { deviceLabel, SUBSCRIBE_MS, subscribeDevice } from "../device.ts";
import { clockAt, durationText, heldBack, isQuiet, knownTimeZone, Reminders, tooShort } from "../routing.ts";
import { topicAddress, webhookAddress } from "../store.ts";
import { SERVICE_WORKER } from "../sw.ts";
import { type Moment, type SessionFacts, SessionTracker } from "../tracker.ts";
import {
	encryptPayload,
	isPushEndpoint,
	isUsableSubscription,
	MAX_PAYLOAD_BYTES,
	newVapidKeys,
	vapidAuthorization,
} from "../webpush.ts";
import { saidTimes } from "../worker.ts";

const NOTE: Note = {
	event: "failed",
	title: "Fix login",
	message: "The run failed.",
	priority: "high",
	session: "s1",
	path: "/at/w/s1",
	url: "https://pi.example/at/w/s1",
	at: Date.UTC(2026, 11, 23, 12, 0, 0),
};

/** RFC 8291's own example (section 5 and appendix A). */
const RFC = {
	text: "When I grow up, I want to be a watermelon",
	ours: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
	theirs: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
	p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
	auth: "BTBZMqHH6r4Tts7J_aSIgg",
	salt: "DGv6ra1nlYgDCS1FRnbzlw",
	message:
		"DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const bytes = (text: string) => Buffer.from(text, "base64url");

/** Decrypts one `aes128gcm` record as the browser holding `RFC.theirs` would. */
function decrypted(record: Buffer): string {
	const hkdf = (salt: Buffer, secret: Buffer, info: Buffer, length: number) =>
		createHmac("sha256", createHmac("sha256", salt).update(secret).digest())
			.update(info)
			.update(Buffer.from([1]))
			.digest()
			.subarray(0, length);
	const salt = record.subarray(0, 16);
	const sender = record.subarray(21, 21 + record[20]!);
	const body = record.subarray(21 + record[20]!);
	const ecdh = createECDH("prime256v1");
	ecdh.setPrivateKey(bytes(RFC.theirs));
	const info = Buffer.concat([Buffer.from("WebPush: info\0"), bytes(RFC.p256dh), sender]);
	const secret = hkdf(bytes(RFC.auth), ecdh.computeSecret(sender), info, 32);
	const key = hkdf(salt, secret, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
	const nonce = hkdf(salt, secret, Buffer.from("Content-Encoding: nonce\0"), 12);
	const decipher = createDecipheriv("aes-128-gcm", key, nonce);
	decipher.setAuthTag(body.subarray(-16));
	const plain = Buffer.concat([decipher.update(body.subarray(0, -16)), decipher.final()]);
	assert.equal(plain.at(-1), 2, "the last record's mark");
	return plain.subarray(0, -1).toString();
}

it("encrypts RFC 8291's example to the byte", () => {
	const made = encryptPayload(Buffer.from(RFC.text), RFC, { privateKey: bytes(RFC.ours), salt: bytes(RFC.salt) });
	assert.equal(made.toString("base64url"), RFC.message);
	assert.equal(decrypted(encryptPayload(Buffer.from("fresh keys and salt"), RFC)), "fresh keys and salt");
	assert.throws(() => encryptPayload(Buffer.alloc(MAX_PAYLOAD_BYTES + 1), RFC), RangeError);
});

it("signs VAPID claims a push service can check with the public key alone", () => {
	const keys = newVapidKeys();
	const now = Date.UTC(2026, 0, 1);
	const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, "https://example.com/", now);
	const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
	assert.equal(key, keys.publicKey);
	const [head, claims, signature] = token!.split(".");
	assert.deepEqual(JSON.parse(bytes(head!).toString()), { typ: "JWT", alg: "ES256" });
	assert.deepEqual(JSON.parse(bytes(claims!).toString()), {
		aud: "https://fcm.googleapis.com",
		exp: now / 1000 + 12 * 60 * 60,
		sub: "https://example.com/",
	});
	const point = bytes(keys.publicKey);
	const jwk = {
		kty: "EC",
		crv: "P-256",
		x: point.subarray(1, 33).toString("base64url"),
		y: point.subarray(33).toString("base64url"),
	};
	const publicKey = createPublicKey({ format: "jwk", key: jwk });
	const signed = Buffer.from(`${head}.${claims}`);
	assert.ok(verify("sha256", signed, { key: publicKey, dsaEncoding: "ieee-p1363" }, bytes(signature!)));
});

it("takes subscriptions at browsers' push services only", () => {
	const endpoints = [
		"https://fcm.googleapis.com/fcm/send/abc",
		"https://jmt17.google.com/fcm/send/abc",
		"https://updates.push.services.mozilla.com/wpush/v2/abc",
		"https://web.push.apple.com/abc",
		"https://wns2-am3p.notify.windows.com/w/?token=abc",
	];
	for (const endpoint of endpoints) assert.ok(isPushEndpoint(endpoint), endpoint);
	const others = [
		"http://fcm.googleapis.com/x",
		"https://127.0.0.1/x",
		"https://google.com/x",
		"https://evil.jmt17.google.com/x",
		"https://fcm.googleapis.com.evil.example/x",
		"https://evilpush.apple.com.example/x",
		"https://notpush.apple.com/x",
		"https://fcm.googleapis.com:8443/x",
		"https://user@fcm.googleapis.com/x",
		"not an address",
	];
	for (const endpoint of others) assert.ok(!isPushEndpoint(endpoint), endpoint);
	const endpoint = endpoints[0]!;
	assert.ok(isUsableSubscription({ endpoint, p256dh: RFC.p256dh, auth: RFC.auth }));
	assert.ok(!isUsableSubscription({ endpoint, p256dh: RFC.p256dh, auth: "c2hvcnQ" }), "a short auth secret");
	const offCurve = Buffer.alloc(65, 7);
	offCurve[0] = 4;
	assert.ok(!isUsableSubscription({ endpoint, p256dh: offCurve.toString("base64url"), auth: RFC.auth }));
});

it("keeps webhook addresses that are http or https without a sign-in in them", () => {
	assert.equal(webhookAddress(" https://ntfy.example/roam#x "), "https://ntfy.example/roam");
	assert.equal(webhookAddress("http://192.168.1.10:8123/api/webhook/x"), "http://192.168.1.10:8123/api/webhook/x");
	for (const bad of ["", "ntfy.example", "file:///etc/passwd", "https://user:pw@example.com/"])
		assert.equal(webhookAddress(bad), undefined, bad);
});

it("reads quiet hours on their own time zone's clock, over midnight too", () => {
	const quiet = { on: true, start: "22:00", end: "08:00", timeZone: "Europe/Lisbon", highPasses: true, summary: true };
	const at = (hour: number, minute = 0) => Date.UTC(2026, 0, 10, hour, minute);
	assert.equal(clockAt(at(0), "Europe/Lisbon"), "00:00");
	assert.deepEqual(
		[at(21, 59), at(22), at(3), at(7, 59), at(8)].map((now) => isQuiet(quiet, now)),
		[false, true, true, true, false],
	);
	// 22:00 UTC is 17:00 in New York and 07:00 in Tokyo.
	assert.equal(isQuiet({ ...quiet, timeZone: "America/New_York" }, at(22)), false);
	assert.equal(isQuiet({ ...quiet, timeZone: "Asia/Tokyo" }, at(22)), true);
	// In summer Lisbon is an hour ahead of UTC.
	assert.equal(isQuiet(quiet, Date.UTC(2026, 6, 10, 21, 30)), true);
	assert.equal(isQuiet({ ...quiet, start: "09:00", end: "17:00" }, at(12)), true);
	assert.equal(isQuiet({ ...quiet, on: false }, at(3)), false);
	assert.equal(isQuiet({ ...quiet, start: "08:00" }, at(8)), false, "no hours at all");
	assert.ok(knownTimeZone("Asia/Tokyo"));
	assert.ok(!knownTimeZone("Mars/Olympus"));
});

it("holds back by switch, priority and quiet hours, and never a test", () => {
	const night = Date.UTC(2026, 0, 10, 3);
	const settings: ChannelSettings = { ...DEFAULT_SETTINGS, quiet: { ...DEFAULT_SETTINGS.quiet, on: true } };
	assert.equal(heldBack(settings, "completed", "normal", night), "quiet-hours");
	assert.equal(heldBack(settings, "failed", "high", night), undefined, "high priority passes");
	const strict = { ...settings, quiet: { ...settings.quiet, highPasses: false } };
	assert.equal(heldBack(strict, "failed", "high", night), "quiet-hours");
	assert.equal(heldBack({ ...DEFAULT_SETTINGS, completed: false }, "completed", "normal", night), "off");
	assert.equal(heldBack({ ...DEFAULT_SETTINGS, needsYou: false }, "needs-you", "high", night), "off");
	assert.equal(heldBack({ ...DEFAULT_SETTINGS, minPriority: "high" }, "completed", "normal", night), "priority");
	assert.equal(heldBack({ ...strict, minPriority: "high" }, "test", "low", night), undefined);
});

it("tells each moment once, and nothing that was so before it started", () => {
	mock.timers.enable({ apis: ["setTimeout"] });
	try {
		const told: string[] = [];
		const tracker = new SessionTracker(1000, (moment: Moment) => told.push(`${moment.event} ${moment.name}`), 100);
		const row = (over: Partial<SessionFacts>): SessionFacts => ({
			session: "s1",
			name: "One",
			attention: "none",
			touchedAt: 900,
			run: "idle",
			answeredAt: 900,
			...over,
		});
		const see = (over: Partial<SessionFacts>) => tracker.observe([row(over)]);
		const taken = () => {
			mock.timers.tick(200);
			return told.splice(0);
		};
		see({});
		tracker.observe([row({ session: "s0", name: "Old failure", attention: "failed", run: "failed" })]);
		assert.deepEqual(taken(), [], "the state at the start is no news");

		see({ attention: "working", run: "busy", answeredAt: 1100 });
		assert.deepEqual(taken(), [], "an answer between tool calls doesn't end the run");
		see({ answeredAt: 1200, touchedAt: 1200 });
		see({ answeredAt: 1200, touchedAt: 1201 });
		assert.deepEqual(taken(), ["completed One"]);
		see({ answeredAt: 1200, touchedAt: 1300 });
		assert.deepEqual(taken(), [], "seen again");

		see({ attention: "working", run: "busy", answeredAt: 1200 });
		see({ answeredAt: 1400 });
		see({ attention: "working", run: "busy", answeredAt: 1400 });
		assert.deepEqual(taken(), [], "the next run began at once");
		see({ answeredAt: 1500 });
		assert.deepEqual(taken(), ["completed One"], "one notice for both");

		see({ answeredAt: 1600 });
		see({ answeredAt: 1650 });
		assert.deepEqual(taken(), ["completed One"]);
		see({ answeredAt: 1650, touchedAt: 1660 });
		assert.deepEqual(taken(), [], "the newer answer was told with it");

		see({ attention: "working", run: "busy", answeredAt: 1650 });
		see({ run: "stopped", answeredAt: 1700 });
		see({ answeredAt: 1700 });
		assert.deepEqual(taken(), [], "stopped by a person");

		see({ attention: "failed", run: "failed", answeredAt: 1700 });
		see({ attention: "failed", run: "failed", answeredAt: 1700, touchedAt: 1800 });
		assert.deepEqual(taken(), ["failed One"]);

		tracker.requests("s1", [
			{ request: "old", raisedAt: 10 },
			{ request: "q1", raisedAt: 2000 },
		]);
		tracker.requests("s1", [{ request: "q1", raisedAt: 2000 }]);
		see({ answeredAt: 2100 });
		assert.deepEqual(taken(), ["needs-you One"], "the turn that ended by asking isn't told twice");
		see({ attention: "working", run: "busy", answeredAt: 2100 });
		see({ answeredAt: 2150 });
		assert.deepEqual(taken(), ["completed One"], "the next run, with the question of the one before still open");
		assert.ok(tracker.waiting("s1"));
		tracker.requests("s1", [{ request: "q1", raisedAt: 2000, passed: true }]);
		assert.ok(!tracker.waiting("s1"), "someone wrote to the agent instead of answering in the form");
		tracker.requests("s1", [{ request: "q1", raisedAt: 2000, passed: false }]);
		assert.ok(!tracker.waiting("s1"), "nor after its worker started anew");
		tracker.requests("s1", [
			{ request: "q1", raisedAt: 2000, passed: false },
			{ request: "approval", raisedAt: 2160, passed: false },
		]);
		assert.ok(tracker.waiting("s1"), "an approval still waits");
		assert.deepEqual(taken(), ["needs-you One"]);
		tracker.requests("s1", [{ request: "q2", raisedAt: 2170 }]);
		tracker.requests("s1", [{ request: "q2", raisedAt: 2170, passed: true }]);
		see({ attention: "working", run: "busy", answeredAt: 2160 });
		see({ answeredAt: 2180 });
		assert.deepEqual(
			taken(),
			["needs-you One", "completed One"],
			"a question someone wrote after doesn't hold it back",
		);
		tracker.requests("s1", []);
		see({ answeredAt: 2200 });
		assert.deepEqual(taken(), ["completed One"]);

		tracker.observe([row({ session: "s2", name: "Quick", touchedAt: 2300, answeredAt: 2300 })]);
		assert.deepEqual(taken(), ["completed Quick"], "a run that began and ended between two looks");
		see({ answeredAt: 2400 });
		tracker.close();
		assert.deepEqual(taken(), [], "nothing after its close");
	} finally {
		mock.timers.reset();
	}
});

/** A `fetch` that answers `status` and keeps what it was asked. */
function answering(status: number) {
	const asked: { url: string; init: RequestInit }[] = [];
	const fetch = async (url: string, init: RequestInit) => {
		asked.push({ url, init });
		return new Response(null, { status });
	};
	return { asked, fetch };
}

it("posts Pushover's form with its own priorities", async () => {
	const { asked, fetch } = answering(200);
	const sent = await sendPushover(fetch, { token: "a".repeat(30), user: "u".repeat(30) }, NOTE);
	assert.deepEqual(sent, { outcome: "sent", status: 200 });
	assert.equal(asked[0]!.url, PUSHOVER_URL);
	assert.equal(asked[0]!.init.redirect, "manual");
	assert.deepEqual(Object.fromEntries(asked[0]!.init.body as URLSearchParams), {
		token: "a".repeat(30),
		user: "u".repeat(30),
		title: "Fix login",
		message: "The run failed.",
		priority: "1",
		timestamp: String(NOTE.at / 1000),
		url: "https://pi.example/at/w/s1",
	});
});

it("says how a webhook ended, and whether another try may help", async () => {
	const outcome = async (status: number) =>
		sendWebhook(answering(status).fetch, "https://hook.example/", undefined, NOTE);
	assert.deepEqual(await outcome(204), { outcome: "sent", status: 204 });
	assert.deepEqual(await outcome(404), { outcome: "refused", status: 404, retry: false });
	assert.deepEqual(await outcome(429), { outcome: "refused", status: 429, retry: true });
	assert.deepEqual(await outcome(503), { outcome: "refused", status: 503, retry: true });
	assert.deepEqual(await outcome(302), { outcome: "refused", status: 302, retry: false }, "never followed");
	const down = () => Promise.reject(new Error("ECONNREFUSED https://hook.example/secret"));
	assert.deepEqual(await sendWebhook(down, "https://hook.example/secret", undefined, NOTE), {
		outcome: "unreachable",
		retry: true,
	});
});

it("signs a webhook's body with its secret, so a receiver can tell whose it is", async () => {
	const { asked, fetch } = answering(200);
	await sendWebhook(fetch, "https://hook.example/", "s3cret", NOTE);
	const header = new Headers(asked[0]!.init.headers).get(SIGNATURE_HEADER)!;
	const [, at, hex] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header)!;
	const body = asked[0]!.init.body as string;
	assert.equal(hex, createHmac("sha256", "s3cret").update(`${at}.${body}`).digest("hex"));
	assert.ok(!body.includes("s3cret"));
	await sendWebhook(fetch, "https://hook.example/", undefined, NOTE);
	assert.equal(new Headers(asked[1]!.init.headers).get(SIGNATURE_HEADER), null);
});

it("publishes to an ntfy topic with its title, priority and link in headers", async () => {
	const { asked, fetch } = answering(200);
	const topic = "https://ntfy.example/my-topic";
	assert.deepEqual(await sendNtfy(fetch, topic, "tk_abc", NOTE), { outcome: "sent", status: 200 });
	const { url, init } = asked[0]!;
	assert.equal(url, topic);
	assert.equal(init.body, "The run failed.");
	const headers = new Headers(init.headers);
	assert.deepEqual(
		["title", "priority", "click", "authorization"].map((name) => headers.get(name)),
		["Fix login", "4", "https://pi.example/at/w/s1", "Bearer tk_abc"],
	);
	await sendNtfy(fetch, topic, undefined, { ...NOTE, title: "Ação\nX: 漢", url: undefined });
	const plain = new Headers(asked[1]!.init.headers);
	const [, word] = /^=\?UTF-8\?B\?(.+)\?=$/.exec(plain.get("title")!)!;
	assert.equal(Buffer.from(word!, "base64").toString(), "Ação X: 漢");
	assert.equal(plain.get("authorization"), null);
	assert.equal(plain.get("click"), null);
});

it("keeps ntfy addresses that name one topic", () => {
	assert.equal(topicAddress(" https://ntfy.sh/my-topic_1 "), "https://ntfy.sh/my-topic_1");
	for (const bad of ["https://ntfy.sh/", "https://ntfy.sh/a/b", "https://ntfy.sh/a?x=1", "https://ntfy.sh/a%20b", "x"])
		assert.equal(topicAddress(bad), undefined, bad);
});

it("skips runs that were too short, but none whose start it didn't see", () => {
	const settings = { ...DEFAULT_SETTINGS, minRunSeconds: 60 };
	assert.deepEqual(
		[59_999, 60_000, undefined].map((took) => tooShort(settings, took)),
		[true, false, false],
	);
	assert.equal(tooShort(DEFAULT_SETTINGS, 0), false);
	assert.deepEqual([0, 45_000, 60_000, 252_000, 3_600_000, 3_930_000].map(durationText), [
		"0 s",
		"45 s",
		"1 min",
		"4 min 12 s",
		"1 h",
		"1 h 5 min",
	]);
});

it("reminds each channel at its own pace, three times at most, while the session waits", () => {
	const minute = 60_000;
	const reminders = new Reminders();
	reminders.start("s1", 0);
	const times = (channel: string, every: number) =>
		Array.from({ length: 60 }, (_, at) => at).filter((at) => reminders.take("s1", channel, every, at * minute));
	assert.deepEqual(times("c1", 5), [5, 10, 15]);
	assert.deepEqual(times("c2", 15), [15, 30, 45]);
	assert.deepEqual(times("c3", 0), []);
	reminders.start("s1", 100 * minute);
	assert.ok(!reminders.take("s1", "c1", 5, 104 * minute));
	assert.ok(reminders.take("s1", "c1", 5, 105 * minute), "a new question starts over");
	reminders.start("s2", 0);
	for (let at = 1; at <= 480; at++) reminders.postpone("s2", "c1", at * minute);
	const morning = Array.from({ length: 30 }, (_, at) => at).filter((at) =>
		reminders.take("s2", "c1", 5, (480 + at) * minute),
	);
	assert.deepEqual(morning, [5, 10, 15], "a night of quiet hours uses none up");
	assert.deepEqual(
		reminders.open((session) => session === "s1"),
		["s1"],
	);
	assert.deepEqual(
		reminders.open(() => false),
		[],
	);
	assert.ok(!reminders.take("s1", "c1", 5, 200 * minute), "answered");
});

it("tells once of a thing in a session that needs someone, in place of the end of the run that led to it", () => {
	mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10_000 });
	try {
		const told: string[] = [];
		const tracker = new SessionTracker(
			10_000,
			({ event, session, thing }) => told.push(`${event} ${session}${thing === undefined ? "" : ` ${thing}`}`),
			100,
		);
		const see = (run: SessionFacts["run"], answeredAt: number) =>
			tracker.observe([
				{
					session: "s1",
					name: "One",
					attention: run === "busy" ? "working" : "none",
					touchedAt: 20_000,
					run,
					answeredAt,
				},
			]);
		const taken = () => {
			mock.timers.tick(200);
			return told.splice(0);
		};
		const goal = { session: "s1", thing: "g1", name: "Ship it", touchedAt: 11_000 };
		const old = { session: "s2", thing: "g2", name: "Old", touchedAt: 9_000 };
		see("idle", 0);
		tracker.things([old]);
		assert.deepEqual(taken(), [], "what waited at the start is no news");

		see("busy", 0);
		tracker.things([old, goal]);
		see("idle", 11_000);
		tracker.things([goal, old]);
		assert.deepEqual(taken(), ["needs-you s1 Ship it"], "it says so while its run is under way");
		assert.deepEqual([tracker.waiting("s1"), tracker.thingOf("s1")], [true, "Ship it"]);

		see("busy", 11_000);
		see("idle", 12_000);
		assert.deepEqual(taken(), ["completed s1"], "a later run is told of, though the thing waits still");

		tracker.things([old]);
		assert.equal(tracker.waiting("s1"), false);
		tracker.things([old, goal]);
		assert.deepEqual(taken(), [], "it was only out of sight: its plugin was off");
		tracker.things([old]);
		see("busy", 12_000);
		see("idle", 13_000);
		tracker.things([old, { ...goal, touchedAt: 13_000 }]);
		assert.deepEqual(taken(), ["needs-you s1 Ship it"], "it says so just after its run");

		tracker.things([]);
		see("busy", 13_000);
		see("stopped", 14_000);
		tracker.things([{ ...goal, touchedAt: 14_000 }]);
		assert.deepEqual(taken(), ["needs-you s1 Ship it"], "its run was cut off");

		const asked = { request: "r1", raisedAt: 14_500 };
		tracker.requests("s1", [asked]);
		assert.equal(tracker.thingOf("s1"), undefined, "an agent asks there too");
		tracker.requests("s1", [{ ...asked, passed: true }]);
		assert.deepEqual([tracker.waiting("s1"), tracker.thingOf("s1")], [true, "Ship it"], "someone wrote past it");
		tracker.things([]);
		assert.equal(tracker.waiting("s1"), false);
	} finally {
		mock.timers.reset();
	}
});

it("measures a run from its first work to its end, over back-to-back ones", () => {
	mock.timers.enable({ apis: ["setTimeout", "Date"], now: 10_000 });
	try {
		const told: Moment[] = [];
		const tracker = new SessionTracker(10_000, (moment) => told.push(moment), 100);
		const see = (session: string, run: "idle" | "busy", answeredAt: number) =>
			tracker.observe([
				{
					session,
					name: session,
					attention: run === "busy" ? "working" : "none",
					touchedAt: 20_000,
					run,
					answeredAt,
				},
			]);
		const took = () => {
			mock.timers.tick(200);
			return told.splice(0).map(({ tookMs }) => tookMs);
		};
		see("before", "busy", 0);
		mock.timers.tick(5_000);
		see("before", "idle", 15_000);
		assert.deepEqual(took(), [undefined], "it began before anyone looked");
		see("s1", "busy", 0);
		mock.timers.tick(30_000);
		see("s1", "idle", 45_000);
		see("s1", "busy", 45_000);
		mock.timers.tick(12_000);
		see("s1", "idle", 58_000);
		assert.deepEqual(took(), [42_000]);
		see("s1", "idle", 60_000);
		assert.deepEqual(took(), [0], "too quick to be seen under way");
	} finally {
		mock.timers.reset();
	}
});

it("sends a device an encrypted push it can read, cut to a push's size, and knows when it is gone", async () => {
	const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: RFC.p256dh, auth: RFC.auth };
	const { asked, fetch } = answering(201);
	const keys = newVapidKeys();
	await sendWebPush(fetch, keys, subscription, NOTE);
	const { url, init } = asked[0]!;
	assert.equal(url, subscription.endpoint);
	const headers = new Headers(init.headers);
	assert.equal(headers.get("content-encoding"), "aes128gcm");
	assert.equal(headers.get("urgency"), "high");
	assert.match(headers.get("authorization")!, /^vapid t=.+, k=/);
	assert.deepEqual(JSON.parse(decrypted(Buffer.from(init.body as Uint8Array))), {
		title: "Fix login",
		message: "The run failed.",
		priority: "high",
		path: "/at/w/s1",
		tag: "s1",
	});
	await sendWebPush(fetch, keys, subscription, { ...NOTE, message: "漢".repeat(1000) });
	const long = JSON.parse(decrypted(Buffer.from(asked[1]!.init.body as Uint8Array))) as { message: string };
	assert.match(long.message, /^漢{500,}…$/);
	assert.equal((await sendWebPush(answering(410).fetch, keys, subscription, NOTE)).gone, true);
	assert.equal((await sendWebPush(answering(500).fetch, keys, subscription, NOTE)).gone, undefined);
});

it("opens a notification's session in the window that already shows it, else in a new one", async () => {
	const listeners = new Map<string, (event: object) => void>();
	const went: string[] = [];
	const windows = ["https://pi.example/w/pi/s1?app=pi.coding.app", "https://pi.example/w/pi"];
	const self = {
		location: { origin: "https://pi.example" },
		addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
		clients: {
			matchAll: async () => windows.map((url) => ({ url, focus: async () => went.push(`focus ${url}`) })),
			openWindow: async (url: string) => went.push(`open ${url}`),
		},
	};
	runInNewContext(SERVICE_WORKER, { self, URL });
	for (const path of ["/at/w/s1", "/at/w/s2", "/"]) {
		let done: Promise<unknown> | undefined;
		const waitUntil = (work: Promise<unknown>) => {
			done = work;
		};
		listeners.get("notificationclick")!({ notification: { close() {}, data: { path } }, waitUntil });
		await done;
	}
	assert.deepEqual(went, [`focus ${windows[0]}`, "open https://pi.example/at/w/s2", "open https://pi.example/"]);
});

it("gives up on a browser that never reaches its push service", async () => {
	const pushManager = { getSubscription: async () => null, subscribe: () => new Promise(() => {}) };
	const browser = {
		window: { isSecureContext: true, PushManager: {} },
		navigator: { serviceWorker: { register: async () => ({ active: { state: "activated" }, pushManager }) } },
		Notification: { requestPermission: async () => "granted" },
	};
	const before = Object.keys(browser).map(
		(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
	);
	for (const [name, value] of Object.entries(browser))
		Object.defineProperty(globalThis, name, { value, configurable: true });
	mock.timers.enable({ apis: ["setTimeout"] });
	try {
		const answer = subscribeDevice("c1" as PushId, newVapidKeys().publicKey);
		await new Promise(setImmediate);
		mock.timers.tick(SUBSCRIBE_MS);
		assert.deepEqual(await answer, { kind: "problem", problem: "pushFailed" });
	} finally {
		mock.timers.reset();
		for (const [name, own] of before) {
			if (own === undefined) Reflect.deleteProperty(globalThis, name);
			else Object.defineProperty(globalThis, name, own);
		}
	}
});

it("names a browser by its own name, not the ones it also claims", () => {
	const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
	assert.equal(deviceLabel(`${mac} Chrome/140.0 Safari/537.36 Edg/140.0`), "Edge on Mac");
	assert.equal(deviceLabel(`${mac} Version/18.0 Safari/605.1.15`), "Safari on Mac");
	const android = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36";
	assert.equal(deviceLabel(android), "Chrome on Android");
	assert.equal(deviceLabel("curl/8"), "Browser");
});

it("knows when someone wrote to the agent, and that plugins' own messages are nobody's", () => {
	const queued = new Map<string, number>();
	const entry = (id: number, kind: string, author: object) =>
		({ type: "entry", value: { id, kind, data: { harness: "drawn", author } } }) as unknown as CommitChange;
	const input = (id: number, status: string, more: object = {}) =>
		({ type: "submission", value: { type: "input", id, status, ...more } }) as unknown as CommitChange;
	const person = { kind: "person", person: "p", name: "Pat" };
	const plugin = (name: string) => ({ kind: "plugin", plugin: name, name: "Someone" });
	assert.deepEqual(saidTimes([entry(1, INPUT_ENTRY, person)], queued, 10), [10]);
	assert.deepEqual(saidTimes([entry(2, "rcarmo.telegram.message", plugin("rcarmo.telegram"))], queued, 20), [20]);
	assert.deepEqual(saidTimes([entry(3, INPUT_ENTRY, plugin("rcarmo.scheduler"))], queued, 30), []);
	// Written while the agent worked, and taken in after it asked something.
	assert.deepEqual(saidTimes([input(7, "queued")], queued, 40), []);
	assert.deepEqual(saidTimes([entry(4, INPUT_ENTRY, person), input(7, "placed", { entry: 4 })], queued, 60), [40]);
	assert.equal(queued.size, 0);
});
