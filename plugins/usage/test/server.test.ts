import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	type SessionId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { fauxAssistantMessage, fauxToolCall, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	Place as PlaceKind,
	person,
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	testHarness,
	testPlugin,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { addDays, dayOf, dayOfId, daysBetween, daysInMonth, monthsBetween } from "../calendar.ts";
import {
	cacheHitRate,
	emptyTotals,
	LedgerKind,
	type Rebill,
	type Report,
	SessionUsage,
	type Totals,
	UsageReports,
} from "../contract.ts";
import { AgentLedger, type Counter, type LedgerAnswer, SessionUsageFeed } from "../own.ts";
import { providerTypeNamed } from "../provider-names.ts";
import { CacheFollower } from "../rebills.ts";
import { type Directory, rangeStart, UsageService } from "../service.ts";
import { type ProviderName, type SessionPlace, UsageStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const cleanups: (() => Promise<unknown> | unknown)[] = [];

afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "usage-test-"));
	cleanups.push(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime();

/** A session id made at local noon of `day`, as Pi Roam makes them (UUIDv7). */
function sessionMadeOn(day: string, tail: number): string {
	const time = at(day).toString(16).padStart(12, "0");
	return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${String(tail).padStart(12, "0")}`;
}

function totals(part: Partial<Totals>): Totals {
	const sums = { ...emptyTotals(), ...part };
	return { ...sums, total: sums.input + sums.output + sums.cacheRead + sums.cacheWrite };
}

function counter(provider: string, model: string, part: Partial<Totals>, conversation = "1"): Counter {
	return { id: `${conversation}:models:${provider}/${model}`, provider, model, usage: totals(part) };
}

const GLOBAL = { workspace: "global", kind: "pi.things.pi", name: "Global" };
const WEB = { workspace: "web", kind: "pi.things.workspace", name: "Website" };
const API = { workspace: "api", kind: "pi.things.workspace", name: "API" };

async function startService(day: string, namesFor = 0) {
	const providers = new Map<string, ProviderName>([
		["p1", { kind: "pi.providers.anthropic", name: "Anthropic" }],
		["p2", { kind: "pi.providers.openai", name: "Work OpenAI" }],
	]);
	const sessions = new Map<string, SessionPlace>();
	const asked: string[] = [];
	const directory: Directory = {
		providers: async (ids) => new Map(ids.map((id) => [id, providers.get(id)])),
		sessions: async (ids) => {
			asked.push(...ids);
			return new Map(ids.map((id) => [id, sessions.get(id)]));
		},
	};
	const clock = { now: at(day) };
	const dataDir = await tempDir();
	let changes = 0;
	const open = () =>
		new UsageService({
			dataDir,
			directory,
			now: () => clock.now,
			namesFor,
			onChange: () => {
				changes += 1;
			},
		});
	const running = { service: open() };
	cleanups.push(() => running.service.close());
	return {
		get service() {
			return running.service;
		},
		restart: () => {
			running.service.close();
			running.service = open();
		},
		clock,
		dataDir,
		providers,
		sessions,
		asked,
		changes: () => changes,
	};
}

const costOn = (report: Report, start: string) => report.buckets.find((bucket) => bucket.start === start)?.cost;

it("counts calendar days and months across leap years, year ends and daylight saving changes", () => {
	assert.equal(addDays("2028-02-28", 1), "2028-02-29");
	assert.equal(addDays("2026-12-31", 1), "2027-01-01");
	assert.equal(daysBetween("2026-03-28", "2026-03-31").length, 4);
	assert.deepEqual(monthsBetween("2026-11-30", "2027-01-01"), ["2026-11", "2026-12", "2027-01"]);
	assert.equal(daysInMonth("2028-02-10"), 29);
	assert.equal(daysInMonth("2026-12-01"), 31);
	assert.equal(dayOfId(sessionMadeOn("2026-12-05", 1)), "2026-12-05");
	assert.equal(dayOf(at("2026-12-05", 0)), "2026-12-05");
	assert.equal(rangeStart("today", "2026-12-23"), "2026-12-23");
	assert.equal(rangeStart("7d", "2026-12-23"), "2026-12-17");
	assert.equal(rangeStart("30d", "2026-12-23"), "2026-11-24");
	assert.equal(rangeStart("month", "2026-12-23"), "2026-12-01");
	assert.equal(rangeStart("all", "2026-12-23"), undefined);
});

it("weighs the cache hit rate by prompt tokens and has none without a prompt", () => {
	assert.equal(cacheHitRate(totals({ input: 10, cacheRead: 80, cacheWrite: 10, output: 900 })), 0.8);
	assert.equal(cacheHitRate(totals({ output: 5 })), undefined);
});

it("books only what a counter gained, on the day it gained it, and never twice", async () => {
	const t = await startService("2026-12-20");
	const session = sessionMadeOn("2026-12-20", 1);
	t.service.record(session, true, []);
	t.service.record(session, false, [counter("p1", "sonnet", { input: 100, output: 10, cost: 0.5 })]);
	t.service.record(session, false, [counter("p1", "sonnet", { input: 100, output: 10, cost: 0.5 })]);
	assert.equal(t.changes(), 1, "an unchanged counter changes nothing");

	t.clock.now = at("2026-12-22");
	t.service.record(session, false, [counter("p1", "sonnet", { input: 300, output: 30, cost: 1.75 })]);
	// A replay of an older report never lowers or repeats what was booked.
	t.service.record(session, false, [counter("p1", "sonnet", { input: 100, output: 10, cost: 0.5 })]);
	t.service.record(session, false, [counter("p1", "sonnet", { input: 300, output: 30, cost: 1.75 })]);

	t.restart();
	t.service.record(session, true, [counter("p1", "sonnet", { input: 300, output: 30, cost: 1.75 })]);

	const report = await t.service.report("7d");
	assert.equal(report.buckets.length, 7);
	assert.equal(costOn(report, "2026-12-20"), 0.5);
	assert.equal(costOn(report, "2026-12-21"), 0);
	assert.equal(costOn(report, "2026-12-22"), 1.25);
	assert.equal(report.totals.input, 300);
	assert.equal(report.totals.cost, 1.75);
	assert.equal(statSync(join(t.dataDir, "usage", "usage.sqlite")).mode & 0o777, 0o600);
});

it("keeps usage from before tracking undated, and out of every dated period", async () => {
	const t = await startService("2026-12-23");
	const old = sessionMadeOn("2026-11-02", 1);
	const fresh = sessionMadeOn("2026-12-23", 2);
	t.service.record(old, true, [counter("p1", "opus", { input: 1000, cost: 9 })]);
	t.service.record(old, false, [counter("p1", "opus", { input: 1100, cost: 10 })]);
	// A session made today can only have spent today, even if tracking missed its start.
	t.service.record(fresh, true, [counter("p1", "opus", { input: 50, cost: 0.25 })]);

	const month = await t.service.report("month");
	assert.equal(month.totals.cost, 1.25);
	assert.equal(month.undated.cost, 0);
	const all = await t.service.report("all");
	assert.equal(all.totals.cost, 10.25);
	assert.equal(all.undated.cost, 9);
	assert.deepEqual(all.buckets, [{ start: "2026-12", cost: 1.25, tokens: 150 }]);

	// Off for a while: what was spent meanwhile has no known day either.
	t.clock.now = at("2026-12-26");
	t.service.record(old, true, [counter("p1", "opus", { input: 1500, cost: 14 })]);
	assert.equal((await t.service.report("all")).undated.cost, 13);
	assert.equal((await t.service.report("month")).totals.cost, 1.25);
});

it("groups by provider and model, dearest first, and keeps the last name of what was deleted", async () => {
	const t = await startService("2026-12-23");
	const session = sessionMadeOn("2026-12-23", 1);
	t.service.record(session, false, [
		counter("p1", "sonnet", { input: 10, cacheRead: 90, cost: 1 }),
		counter("p1", "vendor/opus", { input: 10, cost: 4 }),
		counter("p2", "gpt", { input: 10, cost: 2 }),
		counter("p2", "gpt", { input: 10, cost: 2 }, "2"),
		{ id: "1:tools:classify", provider: "", model: "classify", usage: totals({ input: 5, cost: 0.1 }) },
	]);
	const before = await t.service.report("30d");
	assert.deepEqual(
		before.providers.map(({ name, kind, totals: { cost } }) => [name, kind, cost]),
		[
			["Anthropic", "pi.providers.anthropic", 5],
			["Work OpenAI", "pi.providers.openai", 4],
			["", "", 0.1],
		],
	);
	assert.deepEqual(
		before.providers[0]?.models.map((row) => row.model),
		["vendor/opus", "sonnet"],
	);

	t.providers.delete("p1");
	t.providers.set("p2", { kind: "pi.providers.openai", name: "Renamed" });
	const after = await t.service.report("30d");
	assert.deepEqual(
		after.providers.map((row) => row.name),
		["Anthropic", "Renamed", ""],
	);
});

it("names a provider type as Pi Roam does, and leaves a thing's id to the thing", () => {
	assert.deepEqual(providerTypeNamed("anthropic"), { kind: "pi.providers.anthropic", name: "Anthropic" });
	assert.deepEqual(providerTypeNamed("compatible"), { kind: "pi.providers.compatible", name: "Compatible endpoint" });
	assert.equal(providerTypeNamed("some-lab")?.name, "some-lab");
	assert.equal(providerTypeNamed("01a2a52b-a89c-7172-8ba7-4a59b71da44f"), undefined);
});

it("rolls sessions up through every workspace above them and follows moves, renames and deletions", async () => {
	const t = await startService("2026-12-23");
	const [one, two, three] = [1, 2, 3].map((tail) => sessionMadeOn("2026-12-23", tail)) as [string, string, string];
	t.sessions.set(one, { name: "Fix header", path: [GLOBAL, WEB], exists: true });
	t.sessions.set(two, { name: "Add route", path: [GLOBAL, WEB, API], exists: true });
	t.sessions.set(three, { name: "Scratch", path: [GLOBAL], exists: true });
	t.service.record(one, false, [counter("p1", "sonnet", { input: 10, cost: 1 })]);
	t.service.record(two, false, [counter("p1", "sonnet", { input: 10, cost: 2 })]);
	t.service.record(three, false, [counter("p1", "sonnet", { input: 10, cost: 4 })]);

	const rows = (report: Report) =>
		report.workspaces.map(({ name, depth, sessions, exists, totals: { cost } }) => [
			name,
			depth,
			sessions,
			exists,
			cost,
		]);
	const first = await t.service.report("month");
	assert.deepEqual(rows(first), [
		["Global", 0, 3, true, 7],
		["Website", 1, 2, true, 3],
		["API", 2, 1, true, 2],
	]);
	assert.deepEqual(
		first.sessions.map(({ name, place }) => [name, place.name]),
		[
			["Scratch", "Global"],
			["Add route", "API"],
			["Fix header", "Website"],
		],
	);

	t.sessions.set(three, { name: "Scratch", path: [GLOBAL, { ...WEB, name: "Site" }], exists: true });
	t.sessions.delete(two);
	t.sessions.set(one, { name: "Fix header", path: [GLOBAL, { ...WEB, name: "Site" }], exists: true });
	const second = await t.service.report("month");
	assert.deepEqual(rows(second), [
		["Global", 0, 3, true, 7],
		["Site", 1, 3, true, 7],
		["API", 2, 1, false, 2],
	]);
	assert.deepEqual(
		second.sessions.map(({ name, exists }) => [name, exists]),
		[
			["Scratch", true],
			["Add route", false],
			["Fix header", true],
		],
	);
});

it("projects the month from the days tracked so far and keeps the budget across restarts", async () => {
	const t = await startService("2026-12-11");
	const session = sessionMadeOn("2026-12-11", 1);
	t.service.record(session, false, [counter("p1", "sonnet", { input: 10, cost: 6 })]);
	t.clock.now = at("2026-12-20");
	t.service.record(session, false, [counter("p1", "sonnet", { input: 20, cost: 10 })]);
	t.service.setBudget(25);
	t.restart();

	const { month } = await t.service.report("7d");
	assert.equal(month.days.length, 20);
	assert.equal(month.days[10], 6);
	assert.equal(month.spent, 10);
	// 10 USD over the 10 tracked days (11th to 20th), then 11 more days at 1 USD.
	assert.equal(month.projected, 21);
	assert.equal(month.budget, 25);

	t.service.setBudget(null);
	assert.equal((await t.service.report("7d")).month.budget, null);
	t.clock.now = at("2027-01-01");
	const next = (await t.service.report("month")).month;
	assert.deepEqual([next.month, next.spent, next.days], ["2027-01", 0, [0]]);
});

it("books an opening report on the days its answers were given, newest first, and never past what was gained", async () => {
	const t = await startService("2026-12-23");
	const session = sessionMadeOn("2026-12-01", 1);
	const spent = (day: string, cost: number) => ({ day, usage: totals({ input: cost * 10, cost }) });
	const opus = counter("p1", "opus", { input: 100, cost: 10 });
	// 3 USD of the 10 have no answer behind them, such as a compaction's.
	t.service.record(session, true, [{ ...opus, days: [spent("2026-12-03", 2), spent("2026-12-20", 5)] }]);
	const first = await t.service.report("30d");
	assert.deepEqual([costOn(first, "2026-12-03"), costOn(first, "2026-12-20")], [2, 5]);
	assert.equal(first.trackingSince, "2026-12-03");
	const all = await t.service.report("all");
	assert.deepEqual([all.totals.cost, all.undated.cost], [10, 3]);

	// Off for two days, with answers on both and one more on the day last recorded.
	t.clock.now = at("2026-12-25");
	const later = counter("p1", "opus", { input: 180, cost: 18 });
	const days = [spent("2026-12-03", 2), spent("2026-12-20", 5), spent("2026-12-23", 1), spent("2026-12-25", 7)];
	t.service.record(session, true, [{ ...later, days }]);
	t.service.record(session, true, [{ ...later, days }]);
	const second = await t.service.report("30d");
	assert.deepEqual(
		["2026-12-03", "2026-12-20", "2026-12-23", "2026-12-25"].map((day) => costOn(second, day)),
		[2, 5, 1, 7],
	);
	const everything = await t.service.report("all");
	assert.deepEqual([everything.totals.cost, everything.undated.cost], [18, 3]);
	assert.equal((await t.service.report("today")).totals.cost, 7);
});

it("asks for a session's names again only once they are old or it recorded something", async () => {
	const t = await startService("2026-12-23", 60_000);
	const session = sessionMadeOn("2026-12-23", 1);
	t.service.record(session, false, [counter("p1", "sonnet", { cost: 1 })]);
	await t.service.report("7d");
	await t.service.report("7d");
	assert.deepEqual(t.asked, [session]);
	t.service.record(session, false, [counter("p1", "sonnet", { cost: 2 })]);
	await t.service.report("7d");
	assert.equal(t.asked.length, 2);
	t.clock.now += 60_000;
	await t.service.report("7d");
	assert.equal(t.asked.length, 3);
});

const MINUTE = 60_000;

interface RequestPart {
	readonly minute: number;
	readonly input?: number;
	readonly read?: number;
	readonly write?: number;
	readonly hour?: boolean;
	readonly model?: string;
	/** Dollars paid for the prompt, reads aside. */
	readonly paid?: number;
}

/** A committed answer, as far as `CacheFollower` reads one. */
function answerEntry({
	minute,
	input = 0,
	read = 0,
	write = 0,
	hour = false,
	model = "sonnet",
	paid = 1,
}: RequestPart) {
	const usage = {
		input,
		output: 10,
		cacheRead: read,
		cacheWrite: write,
		...(hour ? { cacheWrite1h: write } : {}),
		totalTokens: input + read + write + 10,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: paid, total: paid },
	};
	const message = { ...fauxAssistantMessage("ok"), provider: "anthropic", model, usage, timestamp: minute * MINUTE };
	return { model: [message] } as unknown as EntryRecord;
}

const entryOf = (part: object) => part as unknown as EntryRecord;
const CACHED = answerEntry({ minute: 0, write: 50_000 });

/** What the last of `entries` paid again. */
function missOf(...entries: readonly EntryRecord[]) {
	const follower = new CacheFollower();
	return entries.map((entry) => follower.follow(entry)).at(-1);
}

it("finds a prompt paid for twice and says why", () => {
	const lost = { write: 60_000, paid: 0.6 };
	const miss = missOf(CACHED, answerEntry({ minute: 1, ...lost }));
	assert.deepEqual([miss?.tokens, miss?.cost, miss?.cause, miss?.gap], [50_000, 0.5, "unknown", MINUTE]);
	assert.equal(missOf(CACHED, answerEntry({ minute: 1, model: "opus", ...lost }))?.cause, "model");
	assert.equal(missOf(CACHED, answerEntry({ minute: 6, ...lost }))?.cause, "idle");
	const system = entryOf({ model: [{ role: "system", content: "New rules", timestamp: 0 }] });
	assert.equal(missOf(CACHED, system, answerEntry({ minute: 1, ...lost }))?.cause, "prompt");
	const hourly = answerEntry({ minute: 0, write: 50_000, hour: true });
	assert.equal(missOf(hourly, answerEntry({ minute: 59, ...lost }))?.cause, "unknown");
	assert.equal(missOf(hourly, answerEntry({ minute: 61, ...lost }))?.cause, "idle");
	// Half of the cached prompt came back.
	assert.equal(missOf(CACHED, answerEntry({ minute: 1, read: 25_000, write: 30_000 }))?.tokens, 25_000);
});

it("leaves hits, small misses, first requests, replaced prompts and free models alone", () => {
	const hit = answerEntry({ minute: 1, read: 50_000, write: 5_000 });
	const whole = answerEntry({ minute: 2, write: 60_000 });
	assert.equal(missOf(whole), undefined, "a conversation's first request has nothing cached");
	assert.equal(missOf(CACHED, hit), undefined);
	const nearly = answerEntry({ minute: 1, read: 48_976, write: 8_000 });
	assert.equal(missOf(CACHED, nearly), undefined, "1,024 tokens or fewer are noise");
	assert.equal(missOf(CACHED, answerEntry({ minute: 1, read: 48_975, write: 8_000 }))?.tokens, 1_025);
	assert.equal(missOf(CACHED, entryOf({ head: 7 }), whole), undefined, "a compaction starts a new prompt");
	assert.equal(missOf(CACHED, entryOf({ edits: [{}] }), whole), undefined, "so does an edit");
	const free = answerEntry({ minute: 2, input: 60_000, paid: 0 });
	assert.equal(missOf(CACHED, free), undefined, "a free model without a cache");
	assert.equal(missOf(answerEntry({ minute: 0, input: 60_000 }), whole), undefined, "nothing was cached before");
});

function rebill(id: string, day: string, part: Partial<Rebill> = {}): Rebill {
	const fixed = { id, at: at(day), provider: "anthropic", model: "sonnet", tokens: 10_000, cost: 0.1, gap: MINUTE };
	return { ...fixed, cause: "idle", ...part };
}

it("sums cache misses by cause and session, each once, and shows an agent only the sessions it can see", async () => {
	const t = await startService("2026-12-23");
	const [one, two] = [1, 2].map((tail) => sessionMadeOn("2026-12-23", tail)) as [string, string];
	t.service.record(one, false, [counter("p1", "sonnet", { input: 10, cacheRead: 30, cost: 1 })]);
	t.service.record(two, false, [counter("p2", "gpt", { input: 10, cost: 5 })]);
	const misses = [
		rebill("1:1", "2026-12-10"),
		rebill("1:2", "2026-12-23"),
		rebill("1:3", "2026-12-23", { cause: "model" }),
	];
	t.service.record(one, false, [], misses);
	t.service.record(one, true, [], misses);
	t.service.record(two, false, [], [rebill("1:1", "2026-12-23", { cause: "model", cost: 2 })]);

	const month = await t.service.report("month");
	assert.deepEqual([month.rebilled.times, month.rebilled.tokens], [4, 40_000]);
	assert.deepEqual(
		month.causes.map(({ cause, rebilled }) => [cause, rebilled.times]),
		[
			["model", 2],
			["idle", 2],
		],
	);
	assert.equal((await t.service.report("today")).rebilled.times, 3);

	const pane = await t.service.sessionReport(one, "month");
	assert.equal(pane.totals.cost, 1);
	assert.deepEqual(pane.rebills.map(({ id }) => id).toSorted(), ["1:1", "1:2", "1:3"]);
	assert.equal(pane.rebills.at(-1)?.id, "1:1", "the oldest comes last");

	const ledger = await t.service.ledger("all", async (session) => session === one);
	assert.equal(ledger.totals.cost, 1);
	assert.equal(ledger.cacheHitRate, 0.75);
	assert.equal(ledger.rebilled.times, 3);
	assert.deepEqual(
		ledger.providers.map(({ provider }) => provider),
		["Anthropic"],
	);
	assert.deepEqual(
		ledger.sessions.map(({ session }) => session),
		[one],
	);
});

it("refuses a database a newer version of the plugin wrote", async () => {
	const t = await startService("2026-12-23");
	const path = join(t.dataDir, "usage", "usage.sqlite");
	const store = new UsageStore(path);
	store.db.exec("PRAGMA user_version = 99");
	store.close();
	assert.throws(() => new UsageStore(path), /newer version of this plugin \(schema 99\)/);
});

it("records real session turns with their workspace, tools and restarts, for the owner alone", async () => {
	const isolated = await tempDir();
	const pluginDir = join(isolated, "usage");
	await cp(ROOT, pluginDir, { recursive: true });
	await (await testPlugin(pluginDir, { kind: "server" }, context)).close(context);

	const server = await testServer({ plugins: [pluginDir, TEST_MODEL_PROVIDER, TEST_PLACES] }, context);
	cleanups.push(() => server.close(context));
	const harness = await testHarness(server, { plugins: [pluginDir] }, context);
	cleanups.push(() => harness.close(context));
	const ownerPrincipal = await owner(server, context);
	const client = await server.client(ownerPrincipal, context);
	const reports = client.hold(UsageReports, {}, context);
	cleanups.push(() => reports.release());

	const settled = async (tokensAbove: number): Promise<Report> => {
		const deadline = Date.now() + 10_000;
		for (;;) {
			const report = await reports.report({ range: "month" }, context);
			if (report.totals.total > tokensAbove) return report;
			if (Date.now() > deadline) throw new Error("Timed out waiting for usage");
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	};

	harness.respond([fauxAssistantMessage("First answer")]);
	await harness.ask("First question", context);
	const first = await settled(0);
	assert.equal(first.providers.length, 1);
	assert.ok(first.providers[0]!.kind.length > 0 && first.providers[0]!.name.length > 0);
	assert.ok(first.totals.output > 0);

	// Two workspaces deep, the rollup lists them from Global down.
	const inner = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: ownerPrincipal.person } as const;
		const make = async (workspace: WorkspaceId, name: string) =>
			(await makeWorkspace(things, PlaceKind, { workspace, name, input: {}, by }, ctx)).workspace;
		return make(await make(await things.pi({}, ctx), "Outer"), "Inner");
	}, context);
	const root = client.hold(Workspace, { workspace: PI_WORKSPACE }, context);
	cleanups.push(() => root.release());
	await root.moveWorkspace!({ workspace: harness.workspace, to: inner }, context);

	harness.respond([
		fauxAssistantMessage(fauxToolCall("codemode", { code: "1 + 1" }), { stopReason: "toolUse" }),
		fauxAssistantMessage("Second answer"),
	]);
	await harness.ask("Second question", context);
	const second = await settled(first.totals.total);
	assert.deepEqual(
		second.workspaces.map(({ name, kind, depth }) => [name, kind === "pi.things.pi", depth]),
		[
			["Root", true, 0],
			["Outer", false, 1],
			["Inner", false, 2],
		],
	);
	assert.equal(second.workspaces[0]?.totals.total, second.totals.total);
	assert.equal(second.sessions.length, 1);

	// A new worker reads the whole ledger again and books none of it twice.
	await harness.restart(context);
	await new Promise((resolve) => setTimeout(resolve, 800));
	const latest = await reports.report({ range: "all" }, context);
	const again = await reports.report({ range: "all" }, context);
	assert.deepEqual(again.totals, latest.totals);
	const ledger = await harness.harness(context);
	assert.ok(ledger);
	harness.respond([fauxAssistantMessage("Third answer")]);
	await harness.ask("Third question", context);
	const third = await settled(latest.totals.total);
	assert.equal(third.undated.total, 0);

	const guest = await server.client(await person(server, { name: "Guest" }, context), context);
	const refused = guest.hold(UsageReports, {}, context);
	cleanups.push(() => refused.release());
	await assert.rejects(refused.report({ range: "all" }, context), /forbidden|owner|denied/i);
	const feed = client.hold(SessionUsageFeed, {}, context);
	cleanups.push(() => feed.release());
	await assert.rejects(
		feed.record({ opening: false, counters: [], rebills: [] }, context),
		/workers only|forbidden|denied/i,
	);

	const pane = client.hold(SessionUsage, { session: harness.session }, context);
	cleanups.push(() => pane.release());
	assert.deepEqual((await pane.report({ range: "all" }, context)).totals, third.totals);
	const guestPane = guest.hold(SessionUsage, { session: harness.session }, context);
	cleanups.push(() => guestPane.release());
	await assert.rejects(guestPane.report({ range: "all" }, context), /no access|forbidden|denied/i);
	const agentLedger = client.hold(AgentLedger, {}, context);
	cleanups.push(() => agentLedger.release());
	await assert.rejects(
		agentLedger.read({ range: "all", scope: "visible" }, context),
		/workers only|forbidden|denied/i,
	);

	const session: SessionId = harness.session;
	assert.equal(third.sessions[0]?.session, session);
	assert.deepEqual(harness.errors, []);
	assert.deepEqual(server.errors, []);
});

it("answers an agent's script from the ledger, for its own session and the ones it can see", async () => {
	const isolated = await tempDir();
	const pluginDir = join(isolated, "usage");
	await cp(ROOT, pluginDir, { recursive: true });
	const server = await testServer({ plugins: [pluginDir, TEST_MODEL_PROVIDER, TEST_PLACES] }, context);
	cleanups.push(() => server.close(context));
	const start = async () => {
		const harness = await testHarness(server, { plugins: [pluginDir] }, context);
		cleanups.push(() => harness.close(context));
		return harness;
	};
	const other = await start();
	other.respond([fauxAssistantMessage("Answer elsewhere")]);
	await other.ask("Question elsewhere", context);
	const harness = await start();
	harness.respond([fauxAssistantMessage("First answer")]);
	await harness.ask("First question", context);

	const client = await server.client(await owner(server, context), context);
	const reports = client.hold(UsageReports, {}, context);
	cleanups.push(() => reports.release());
	for (let tries = 0; (await reports.report({ range: "all" }, context)).sessions.length < 2; tries += 1) {
		assert.ok(tries < 200, "both sessions are recorded");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}

	const read = async (input: string) => {
		const code = `return await tools.rcarmo__usage__ledger__read(${input});`;
		harness.respond([
			fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
			fauxAssistantMessage("Read."),
		]);
		await harness.ask("How much?", context);
		const text = harness.results().at(-1)!.text;
		assert.ok(text.includes("{"), text);
		return JSON.parse(text.slice(text.indexOf("{"))) as LedgerAnswer;
	};
	assert.match(harness.sections().get("codemode") ?? "", /rcarmo__usage__ledger/);
	const before = (await reports.report({ range: "all" }, context)).sessions.find(
		(row) => row.session === harness.session,
	);
	const own = await read("{}");
	assert.ok(own.totals.total > before!.totals.total, "the request that asks is in the answer");
	assert.deepEqual([own.range, own.sessions.map(({ session }) => session)], ["all", [harness.session]]);
	assert.ok(own.totals.output > 0);
	const visible = await read('{ range: "today", scope: "visible" }');
	// Sibling sessions are not each other's to see: this one's agent isn't told the other exists.
	assert.deepEqual(
		visible.sessions.map(({ session }) => session),
		[harness.session],
	);
	assert.notEqual(other.session, harness.session);

	// A place's own switches override Global's: with the tool off there, its agents can't read.
	const things = await thingsStore(server.host, context);
	const by = { kind: "person", person: (await owner(server, context)).person } as const;
	const args = {
		kind: LedgerKind.name,
		workspace: harness.workspace,
		name: "Usage ledger",
		input: { disabled: ["read" as const] },
		by,
	};
	const thing = await things.make(args, context);
	await harness.held(thing, () => true, context);
	harness.respond([
		fauxAssistantMessage(fauxToolCall("codemode", { code: "return typeof tools.rcarmo__usage__ledger__read" }), {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Off."),
	]);
	await harness.ask("And now?", context);
	assert.match(harness.results().at(-1)!.text, /undefined|not|unknown/i);
	assert.doesNotMatch(harness.results().at(-1)!.text, /function/);
	assert.deepEqual([...other.errors, ...harness.errors, ...server.errors], []);
});
