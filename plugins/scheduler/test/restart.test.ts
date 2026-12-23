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

it("says it does not know how a run it cut off ended, and sends it no second time", async () => {
	p = await place([slow(8), "Survived."]);
	const session = await p.session("Restarted");
	const task = await p.task(p.owner, "Long", { session });
	await p.runNow(task);
	await p.runs(task, (newest) => newest?.status === "running");
	await p.restart();
	const [run] = await p.runs(task, (newest) => newest?.endedAt !== null);
	assert.deepEqual([run!.status, run!.reason], ["uncertain", "noReport"]);
	assert.deepEqual(await p.prompts(session), [run!.run]);
});
