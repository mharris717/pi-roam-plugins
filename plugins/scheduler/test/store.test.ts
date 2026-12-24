// The store alone: an occurrence has one run, and a run moves only under its fence. No clock runs here.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type EpochMs,
	type PiRoamPrincipal,
	type Reference,
} from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { FAILURES_MAX, RUNS_KEPT, type RunId, type Schedule, type TaskId, TaskKind } from "../contract.ts";
import { type Override, SchedulerStore } from "../own.server.ts";
import { serveStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const task = ids.thing("t1", TaskKind) as TaskId;
const session = ids.session("s1");
const at = (iso: string) => Date.parse(iso) as EpochMs;
const START = at("2027-01-01T00:00:00Z");
const later = (ms: number) => (START + ms) as EpochMs;

let k: KindServer<typeof TaskKind>;
beforeEach(async () => {
	k = await kindServer(
		{ name: "rcarmo.scheduler", root: ROOT, server: defineFacet((host) => serveStore(host)) },
		TaskKind,
		context,
	);
});
afterEach(() => k.close());

type Store = Reference<typeof SchedulerStore>;

/** `fn` with the store, as the server. */
const withStore = (fn: (store: Store, ctx: Ctx<PiRoamPrincipal>) => Promise<void>) =>
	k.host.root(async (ctx) => fn(await ctx.get(SchedulerStore, {}), ctx), context);

/** Writes the task, due at `nextAt` on `schedule`. */
const create = (
	store: Store,
	ctx: Ctx<PiRoamPrincipal>,
	{ schedule = { kind: "every", minutes: 1 } as Schedule, nextAt = later(60_000), muted = false } = {},
) =>
	store.create(
		{
			record: {
				task,
				state: {
					session,
					prompt: "Go.",
					schedule,
					timezone: "UTC",
					quietHours: null,
					model: null,
					enabled: true,
					muted,
					nextAt,
					stopped: null,
				},
				author: { kind: "server" },
				anchor: START,
				rev: 0,
			},
		},
		ctx,
	);

const runsOf = async (store: Store, ctx: Ctx<PiRoamPrincipal>) =>
	(await store.runs.ofTask.page({ task }, 200, ctx)).items;

const OVERRIDE = {
	conversation: "1",
	from: null,
	to: { provider: "p1", model: "m1", thinking: "off" },
} as unknown as Override;

describe("claim", () => {
	it("makes one run however many occurrences were missed, and moves on from now", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx);
			assert.equal(await store.claim({ now: later(59_999) }, ctx), false);
			assert.deepEqual(await runsOf(store, ctx), []);
			await store.claim({ now: later(10 * 60_000 + 5) }, ctx);
			await store.claim({ now: later(10 * 60_000 + 5) }, ctx);
			const runs = await runsOf(store, ctx);
			assert.deepEqual(
				runs.map(({ at, status }) => [at, status]),
				[[later(60_000), "queued"]],
			);
			assert.equal((await store.read({ task }, ctx))!.state.nextAt, later(11 * 60_000));
		}));

	it("finishes a one-time task", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx, { schedule: { kind: "once", at: "2027-01-01T00:01:00Z" } });
			await store.claim({ now: later(60_000) }, ctx);
			const { state } = (await store.read({ task }, ctx))!;
			assert.deepEqual([state.nextAt, state.enabled, state.stopped], [null, false, "finished"]);
			assert.equal((await runsOf(store, ctx)).length, 1);
		}));

	it("keeps the newest runs only", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx, { muted: true });
			for (let minute = 1; minute <= RUNS_KEPT + 7; minute++)
				await store.claim({ now: later(minute * 60_000) }, ctx);
			const runs = await runsOf(store, ctx);
			assert.equal(runs.length, RUNS_KEPT);
			assert.equal(runs[0]!.at, later((RUNS_KEPT + 7) * 60_000));
		}));
});

describe("lease and fence", () => {
	const lease = async (store: Store, now: EpochMs, ctx: Ctx<PiRoamPrincipal>) =>
		store.lease({ now, until: (now + 1000) as EpochMs, max: 10 }, ctx);

	it("hands a run to one at a time, and again once a lease lapsed with nothing sent", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx);
			await store.claim({ now: later(60_000) }, ctx);
			const [first] = await lease(store, later(60_000), ctx);
			assert.deepEqual(await lease(store, later(60_500), ctx), []);
			const [second] = await lease(store, later(61_000), ctx);
			assert.equal(second!.run, first!.run);
			const to = { status: "sending", wakeAt: later(62_000) } as const;
			assert.equal(await store.move({ run: first!.run, fence: first!.fence, to }, ctx), false, "the old lease");
			assert.equal(await store.move({ run: second!.run, fence: second!.fence, to }, ctx), true);
		}));

	it("never hands out again what may have been sent; the session's word still settles it", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx);
			await store.claim({ now: later(60_000) }, ctx);
			const [held] = await lease(store, later(60_000), ctx);
			const { run, fence } = held!;
			await store.move({ run, fence, to: { status: "sending", wakeAt: later(61_000) } }, ctx);
			assert.deepEqual(await lease(store, later(61_000), ctx), []);
			assert.deepEqual(await lease(store, later(9_000_000), ctx), []);
			const [row] = await runsOf(store, ctx);
			assert.deepEqual([row!.status, row!.reason], ["uncertain", "sendUnknown"]);
			const now = later(100_000);
			const other = ids.session("s2");
			assert.equal(await store.report({ run, session: other, status: "done", now }, ctx), false, "not its session");
			assert.equal(await store.report({ run, session, status: "done", now }, ctx), true);
			assert.equal(await store.report({ run, session, status: "failed", now }, ctx), false, "once");
			const [after] = await runsOf(store, ctx);
			assert.deepEqual([after!.status, after!.reason], ["done", null]);
		}));

	it("keeps a run awake until its model is put back, also once the task is gone", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx);
			await store.claim({ now: later(60_000) }, ctx);
			const [held] = await lease(store, later(60_000), ctx);
			const { run, fence } = held!;
			const to = { status: "running", wakeAt: later(120_000), override: OVERRIDE } as const;
			await store.move({ run, fence, to }, ctx);
			assert.equal(await store.overridden({ session, run: "other" as RunId }, ctx), true);
			assert.equal(await store.overridden({ session, run }, ctx), false);
			await store.forget({ task }, ctx);
			await store.report({ run, session, status: "done", now: later(70_000) }, ctx);
			const [back] = await lease(store, later(70_000), ctx);
			assert.deepEqual([back!.status, back!.override], ["done", OVERRIDE]);
			await store.move({ run, fence: back!.fence, to: { wakeAt: 0 as EpochMs, override: null } }, ctx);
			assert.deepEqual(await runsOf(store, ctx), []);
		}));

	it("takes a run back from whoever is about to send it when its task is paused", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx);
			await store.claim({ now: later(60_000) }, ctx);
			const [held] = await lease(store, later(60_000), ctx);
			const record = (await store.read({ task }, ctx))!;
			const paused = { ...record, state: { ...record.state, enabled: false, nextAt: null } };
			assert.equal(
				await store.save({ record: { ...paused, rev: record.rev - 1 }, drop: true }, ctx),
				false,
				"stale",
			);
			assert.equal(await store.save({ record: paused, drop: true }, ctx), true);
			const to = { status: "sending", wakeAt: later(62_000) } as const;
			assert.equal(await store.move({ run: held!.run, fence: held!.fence, to }, ctx), false);
			const [row] = await runsOf(store, ctx);
			assert.deepEqual([row!.status, row!.reason], ["skipped", "paused"]);
		}));
});

describe("a task that keeps failing", () => {
	/** Runs the task by hand and ends the run in `status`, `after` its start. */
	const end = async (
		store: Store,
		ctx: Ctx<PiRoamPrincipal>,
		status: "failed" | "done" | "stopped",
		after: number,
	) => {
		const run = `r${String(after).padStart(9, "0")}` as RunId;
		assert.equal(await store.runNow({ task, run, now: later(after) }, ctx), "made");
		const [held] = await store.lease({ now: later(after), until: later(after + 1), max: 1 }, ctx);
		await store.move({ run, fence: held!.fence, to: { status: "running", wakeAt: later(after + 1) } }, ctx);
		assert.equal(await store.report({ run, session, status, now: later(after) }, ctx), true);
	};
	const stopped = async (store: Store, ctx: Ctx<PiRoamPrincipal>) => (await store.read({ task }, ctx))!.state.stopped;

	it("stops after so many failures in a row; an answer starts the count again, a Stop doesn't", () =>
		withStore(async (store, ctx) => {
			await create(store, ctx);
			let now = 0;
			for (let failed = 1; failed < FAILURES_MAX; failed++) await end(store, ctx, "failed", ++now);
			await end(store, ctx, "done", ++now);
			for (let failed = 1; failed < FAILURES_MAX; failed++) await end(store, ctx, "failed", ++now);
			await end(store, ctx, "stopped", ++now);
			assert.equal(await stopped(store, ctx), null);
			await end(store, ctx, "failed", ++now);
			assert.equal(await stopped(store, ctx), "failing");
			// Resumed, only what came after counts.
			const record = (await store.read({ task }, ctx))!;
			const state = { ...record.state, enabled: true, stopped: null };
			await store.save({ record: { ...record, state, anchor: later(now + 1) }, drop: false }, ctx);
			await end(store, ctx, "failed", now + 2);
			assert.equal(await stopped(store, ctx), null);
		}));
});
