// What a stopped server leaves: a real one, stopped and started again on its data.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { type Place, place, soon } from "./place.ts";

/** An answer that keeps its session at work for `seconds`. */
const slow = (seconds: number) => callAnswer("bash", { command: `sleep ${seconds}` });

let p: Place;
afterEach(async () => {
	await p?.close();
});

it("runs what came due meanwhile once, late, and keeps the run log", async () => {
	p = await place(["Said."]);
	const session = await p.session("Restarted");
	const kept = await p.task(p.owner, "Kept", { session });
	await p.runNow(kept);
	const before = await p.runs(kept, (newest) => newest?.cause === "manual" && newest.status === "done");
	await p.held(p.owner, kept, (ref, ctx) => ref.pause!(ctx));
	const late = await p.task(p.owner, "Late", { session, schedule: soon(2500) });
	await p.restart();
	const runs = await p.runs(late, (newest) => newest?.status === "done");
	assert.equal(runs.length, 1);
	assert.deepEqual(await p.runs(kept, () => true), before);
});

it("sends no second time a run cut off as it began, and says so when it can't tell how that ended", async () => {
	p = await place([slow(8), "Survived."]);
	const session = await p.session("Restarted");
	const task = await p.task(p.owner, "Long", { session });
	await p.runNow(task);
	await p.runs(task, (newest) => newest?.status === "running");
	await p.restart();
	const [run] = await p.runs(task, (newest) => newest?.endedAt !== null);
	// Whether the session had begun on it when the server stopped is a race: it answers later, or nobody can tell.
	assert.ok(run!.status === "done" || run!.reason === "noReport", `${run!.status} ${run!.reason}`);
	assert.deepEqual(await p.prompts(session), [run!.run]);
});

it("carries on with a run its session was in the middle of, on the same prompt", async () => {
	p = await place([slow(30), "Done after all."]);
	const session = await p.session("Resumed");
	const task = await p.task(p.owner, "Resumed", { session });
	await p.runNow(task);
	await p.runs(task, (newest) => newest?.status === "running");
	// The model has asked for its command by then.
	await new Promise((resolve) => setTimeout(resolve, 4000));
	await p.restart();
	const [run] = await p.runs(task, (newest) => newest?.endedAt !== null);
	assert.deepEqual([run!.status, run!.reason], ["done", null]);
	assert.deepEqual(await p.prompts(session), [run!.run]);
});
