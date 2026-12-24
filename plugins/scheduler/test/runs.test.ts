// Tasks run on a real server: real session workers take the prompts, only the model is a test's.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	idOf,
	type SessionId,
	sleep,
	ThingsList,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids } from "@earendil-works/pi-roam/v1/testing";
import { SchedulerStore } from "../own.server.ts";
import { type Place, place, soon } from "./place.ts";

/** An answer that keeps its session at work for `seconds`. */
const slow = (seconds: number) => callAnswer("bash", { command: `sleep ${seconds}` });

let p: Place;
afterEach(async () => {
	await p?.close();
});

/** The newest answers of `session`'s agent, each after the input it followed. */
const answers = (session: SessionId) =>
	p.asServer(async (ctx) => (await (await ctx.get(SessionControl, { session })).answer({ entries: 50 }, ctx)).answers);

/** `read` of `session`'s agent thing, as the server. */
const agent = <T>(session: SessionId, read: (choice: { model: ModelChoice | null }[]) => T) =>
	p.asServer(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, ctx);
		const ref = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
		const main = await until(ref.main, (key) => key !== null, ctx);
		const settings = await until(ref.settings, () => true, ctx);
		const own = settings.rows.find(({ conversation }) => conversation === main)?.model;
		return read([{ model: own ?? (await until(ref.model, () => true, ctx)) }]);
	});

describe("a due task", () => {
	it("sends its prompt once, as the scheduler, and a one-time task is finished", async () => {
		p = await place(["All is well."]);
		const session = await p.session("Reports");
		const task = await p.task(p.owner, "Morning report", { session, schedule: soon(3000) });
		const [run] = await p.runs(task, (newest) => newest?.status === "done");
		assert.equal(run!.cause, "schedule");
		assert.ok(run!.sentAt! >= run!.at && run!.endedAt! >= run!.sentAt!);
		const state = await p.state(task, ({ stopped }) => stopped !== null);
		assert.deepEqual([state.stopped, state.enabled, state.nextAt], ["finished", false, null]);
		assert.deepEqual(
			(await answers(session)).map(({ text, author }) => ({ text, author })),
			[
				{
					text: "All is well.",
					author: { kind: "plugin", plugin: "rcarmo.scheduler", name: "Morning report" },
				},
			],
		);
		await assert.rejects(
			p.held(p.owner, task, (ref, ctx) => ref.resume!(ctx)),
			/has passed/,
		);
		assert.deepEqual(p.server.errors, []);
	});

	it("logs an occurrence while muted and sends nothing; by hand it runs all the same", async () => {
		p = await place(["By hand."]);
		const session = await p.session("Quiet");
		const task = await p.task(p.owner, "Muted", { session, schedule: soon(3000), muted: true });
		const [muted] = await p.runs(task, (newest) => newest !== undefined);
		assert.deepEqual([muted!.status, muted!.reason, muted!.sentAt], ["skipped", "muted", null]);
		assert.deepEqual(await answers(session), []);
		await p.runNow(task);
		await p.runs(task, (newest) => newest?.cause === "manual" && newest.status === "done");
		assert.equal((await answers(session)).length, 1);
	});

	it("skips an occurrence, and refuses a run by hand, while a run is under way", async () => {
		p = await place([slow(6), "Done."]);
		const session = await p.session("Slow");
		const task = await p.task(p.owner, "Slow", { session, schedule: soon(5000) });
		const first = await p.runNow(task);
		await p.runs(task, (newest) => newest?.status === "running");
		await assert.rejects(p.runNow(task), /under way/);
		const [skipped] = await p.runs(task, (_newest, all) => all.length === 2);
		assert.deepEqual([skipped!.status, skipped!.reason], ["skipped", "overlap"]);
		await p.runs(task, (_newest, all) => all.find(({ run }) => run === first)?.status === "done");
		assert.equal((await answers(session)).length, 1);
	});

	it("says a person's Stop stopped it", async () => {
		p = await place([slow(30), "Never said."]);
		const session = await p.session("Stopped");
		const task = await p.task(p.owner, "Stopped", { session });
		await p.runNow(task);
		await p.runs(task, (newest) => newest?.status === "running");
		await p.asServer(async (ctx) => {
			const control = await ctx.get(SessionControl, { session });
			// Its run may be starting still.
			for (let tries = 0; tries < 50 && !(await control.stop({}, ctx)).stopped; tries++);
		});
		await p.runs(task, (newest) => newest?.status === "stopped");
	});
});

describe("a prompt that waits behind another run", () => {
	it("runs once that run is stopped, and only once", async () => {
		p = await place([slow(30), "The news.", "More news."]);
		const session = await p.session("Busy");
		const first = await p.task(p.owner, "First", { session });
		const second = await p.task(p.owner, "Second", { session });
		await p.runNow(first);
		await p.runs(first, (newest) => newest?.status === "running");
		const behind = await p.runNow(second);
		await p.runs(second, (newest) => newest?.sentAt !== null);
		await p.asServer(async (ctx) => {
			const control = await ctx.get(SessionControl, { session });
			for (let tries = 0; tries < 50 && !(await control.stop({}, ctx)).stopped; tries++);
		});
		await p.runs(first, (newest) => newest?.status === "stopped");
		await p.runs(second, (newest) => newest?.status === "done");
		const next = await p.runNow(second);
		await p.runs(second, (newest) => newest?.run === next && newest.status === "done");
		assert.deepEqual((await p.prompts(session)).slice(1), [behind, next]);
		assert.deepEqual(p.server.errors, []);
	});
});

describe("a waiting prompt", () => {
	/** A session at work, and behind that a scheduled run of `task`; `stop` ends what is under way. */
	const behind = async () => {
		p = await place([slow(30), "By hand."]);
		const session = await p.session("Busy");
		const first = await p.task(p.owner, "First", { session });
		await p.runNow(first);
		await p.runs(first, (newest) => newest?.status === "running");
		const task = await p.task(p.owner, "Second", { session, schedule: soon(2_000) });
		await p.runs(task, (newest) => newest?.status === "running");
		const stop = async () => {
			await p.asServer(async (ctx) => {
				const control = await ctx.get(SessionControl, { session });
				for (let tries = 0; tries < 50 && !(await control.stop({}, ctx)).stopped; tries++);
			});
			await p.runs(first, (newest) => newest?.status === "stopped");
		};
		return { session, task, stop };
	};

	it("is taken back when its task is paused, but not one sent by hand", async () => {
		const { session, task, stop } = await behind();
		await p.held(p.owner, task, (ref, ctx) => ref.pause!(ctx));
		const [run] = await p.runs(task, (newest) => newest?.status === "skipped");
		assert.deepEqual([run!.reason, run!.sentAt], ["paused", null]);
		const byHand = await p.runNow(task);
		await p.runs(task, (newest) => newest?.run === byHand && newest.status === "running");
		await p.held(p.owner, task, (ref, ctx) => ref.pause!(ctx));
		await stop();
		await p.runs(task, (newest) => newest?.run === byHand && newest.status === "done");
		assert.deepEqual((await p.prompts(session)).slice(1), [byHand]);
		assert.deepEqual(p.server.errors, []);
	});

	it("is taken back when its task is muted or removed", async () => {
		const { session, task, stop } = await behind();
		await p.held(p.owner, task, (ref, ctx) => ref.update!({ muted: true }, ctx));
		const [run] = await p.runs(task, (newest) => newest?.status === "skipped");
		assert.equal(run!.reason, "muted");
		const other = await p.task(p.owner, "Third", { session });
		await p.runNow(other);
		await p.runs(other, (newest) => newest?.status === "running");
		await p.asServer(async (ctx) => (await ctx.get(Things, {})).remove({ thing: other }, ctx));
		await sleep(1_000, BACKGROUND_CONTEXT);
		await stop();
		await sleep(1_000, BACKGROUND_CONTEXT);
		assert.equal((await p.prompts(session)).length, 1);
		assert.deepEqual(p.server.errors, []);
	});

	it("isn't asked for in a session that is archived or removed", async () => {
		const { session, task } = await behind();
		const move = (what: "archive" | "remove") =>
			p.as(p.owner, async (ctx) => {
				const home = await ctx.get(Workspace, { workspace: p.home });
				if (what === "archive") await home.archiveWorkspace!({ workspace: session, archived: true }, ctx);
				else await home.removeWorkspace!({ workspace: session }, ctx);
			});
		await move("archive");
		const before = Date.now();
		await p.held(p.owner, task, (ref, ctx) => ref.pause!(ctx));
		await move("remove");
		await p.asServer(async (ctx) => (await ctx.get(Things, {})).remove({ thing: task }, ctx));
		assert.ok(Date.now() - before < 10_000, "nothing waited for its worker");
		assert.deepEqual(p.server.errors, []);
	});
});

describe("pause and resume", () => {
	it("has no next time while paused, and counts from the resume", async () => {
		p = await place();
		const session = await p.session("Paused");
		const task = await p.task(p.owner, "Every hour", { session, schedule: { kind: "every", minutes: 60 } });
		const first = await p.state(task, ({ nextAt }) => nextAt !== null);
		await p.held(p.owner, task, (ref, ctx) => ref.pause!(ctx));
		await p.state(task, ({ enabled, nextAt }) => !enabled && nextAt === null);
		const before = Date.now();
		await p.held(p.owner, task, (ref, ctx) => ref.resume!(ctx));
		const again = await p.state(task, ({ enabled }) => enabled);
		assert.ok(again.nextAt! >= before + 3_600_000 && again.nextAt! > first.nextAt!);
	});
});

describe("a task's model", () => {
	it("runs on it and puts the session's own back", async () => {
		p = await place([slow(3), "On the other model."]);
		const session = await p.session("Models");
		const other = { ...p.model, model: ids.model("faux-thinking") };
		const task = await p.task(p.owner, "Other model", { session, model: other });
		await p.runNow(task);
		await p.runs(task, (newest) => newest?.status === "running");
		assert.equal(await agent(session, ([main]) => main!.model?.model), "faux-thinking");
		await p.runs(task, (newest) => newest?.status === "done");
		await settled();
		assert.deepEqual(await agent(session, ([main]) => main!.model), p.model);
	});

	it("is refused when the session isn't offered it", async () => {
		p = await place();
		const session = await p.session("Models");
		const none = { ...p.model, model: ids.model("faux-none") };
		await assert.rejects(p.task(p.owner, "None", { session, model: none }), /not offered/);
	});
});

/** Waits until no run needs anything more: a model put back too. */
async function settled(): Promise<void> {
	await p.asServer(async (ctx) => {
		const store = await ctx.get(SchedulerStore, {});
		for (;;) {
			const { items } = await store.dueRuns.waking.page({}, 1, ctx);
			if (items.length === 0) return;
			await sleep(100, ctx);
		}
	});
}
