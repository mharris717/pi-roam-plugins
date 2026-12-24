import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type JsonValue, until } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids, type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { ExperimentKind, type TrialReport } from "../contract.ts";
import { autoresearchPlugin } from "../plugin.ts";
import autoresearchServer from "../server.ts";
import { INPUT } from "./experiment-input.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof ExperimentKind>;
beforeEach(async () => {
	k = await kindServer(
		{ name: autoresearchPlugin.name, root: ROOT, server: autoresearchServer },
		ExperimentKind,
		context,
	);
});
afterEach(() => k.close());

const MAIN = conversationKey(1 as never);
const HYPOTHESIS = { hypothesis: "Cache the tokens", runner: "worker-1", conversation: MAIN };
const KEPT: Omit<TrialReport, "token"> = {
	outcome: "kept",
	rounds: [[80]],
	again: [],
	simpler: false,
	secondary: [{ name: "rss_mb", value: 50 }],
	detail: "",
	commit: "2222222222222222222222222222222222222222",
	seconds: 1,
};

/** An experiment, and a session's agent and a person who may run and stop it. */
async function setUp(input: JsonValue = INPUT) {
	const ann = await k.person("Ann");
	const session = ids.session("s1");
	const experiment = await k.thingIn(k.pi, "Parser", input);
	await k.role(k.pi, experiment, { kind: "person", person: ann.person }, "participant");
	await k.role(k.pi, experiment, { kind: "agent", session }, "participant");
	return { ann, agent: { kind: "worker", session } as const, experiment };
}

it("starts at the baseline, keeps an improvement and records what was reverted", async () => {
	const { agent, experiment } = await setUp();
	await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
		await until(ref.experiment!, (now) => now.best === 100 && now.trials === 0, within("the baseline", ctx));
		const first = await ref.beginTrial!(HYPOTHESIS, ctx);
		assert.equal(first.trial, 1);
		await until(ref.experiment!, (now) => now.running?.hypothesis === "Cache the tokens", within("the claim", ctx));
		const kept = await ref.finishTrial!({ token: first.token, ...KEPT }, ctx);
		assert.deepEqual([kept.best, kept.bestTrial, kept.commit, kept.running], [80, 1, KEPT.commit, null]);

		const second = await ref.beginTrial!(HYPOTHESIS, ctx);
		const reverted = { ...KEPT, token: second.token, outcome: "reverted" as const, rounds: [[79]], commit: "" };
		assert.equal((await ref.finishTrial!(reverted, ctx)).best, 80, "a reverted trial moves nothing");
		await ref.writeNote!({ trial: 2, text: "Within the noise" }, ctx);
		await until(
			ref.trials!,
			(rows) =>
				rows.map(({ outcome }) => outcome).join() === "baseline,kept,reverted" &&
				rows[2]?.note === "Within the noise",
			within("the log", ctx),
		);
		await assert.rejects(ref.writeNote!({ trial: 9, text: "?" }, ctx), /no trial 9/);
	});
});

it("refuses to keep what does not beat the best, and a trial given up", async () => {
	const { agent, experiment } = await setUp();
	await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
		const { token } = await ref.beginTrial!(HYPOTHESIS, ctx);
		await assert.rejects(ref.finishTrial!({ token, ...KEPT, rounds: [[96]] }, ctx), /only an improvement/);
		await assert.rejects(ref.finishTrial!({ token, ...KEPT, secondary: [] }, ctx), /only an improvement/, "a guard");
		await assert.rejects(
			ref.finishTrial!({ token, ...KEPT, rounds: [[55, 80, 105]] }, ctx),
			/only an improvement/,
			"noise",
		);
		const slower = { ...KEPT, rounds: [[80], [80]], again: [82] };
		await assert.rejects(
			ref.finishTrial!({ token, ...slower }, ctx),
			/only an improvement/,
			"the best got faster too",
		);
		await ref.abandonTrial!({ token }, ctx);
		await assert.rejects(ref.finishTrial!({ token, ...KEPT }, ctx), /given up/);
		assert.equal((await ref.beginTrial!(HYPOTHESIS, ctx)).trial, 1, "nothing was recorded");
	});
});

it("runs one trial at a time, taking over from a worker that is gone, up to the last trial", async () => {
	const { agent, experiment } = await setUp({ ...INPUT, maxTrials: 1 });
	await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
		const lost = await ref.beginTrial!(HYPOTHESIS, ctx);
		await assert.rejects(ref.beginTrial!(HYPOTHESIS, ctx), /still running/);
		await assert.rejects(ref.stopLoop!({}, ctx), /still running/);
		const { token } = await ref.beginTrial!({ ...HYPOTHESIS, runner: "worker-2" }, ctx);
		await assert.rejects(ref.finishTrial!({ token: lost.token, ...KEPT }, ctx), /given up/);
		await ref.finishTrial!({ token, ...KEPT }, ctx);
		await assert.rejects(ref.beginTrial!(HYPOTHESIS, ctx), /all 1 trials are used/);
	});
});

it("lets a person stop it, and only a person resume it then", async () => {
	const { ann, agent, experiment } = await setUp();
	await k.holding(ann, k.pi, experiment, async (person, personCtx) => {
		assert.equal(person.beginTrial, undefined, "people record no trials");
		await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
			await person.stopLoop!({}, personCtx);
			await assert.rejects(ref.beginTrial!(HYPOTHESIS, ctx), /a person stopped/);
			assert.equal((await ref.stopLoop!({ summary: "Done" }, ctx)).stoppedBy, "person");
			await assert.rejects(ref.resumeLoop!({}, ctx), /only a person can resume/);
			await person.resumeLoop!({}, personCtx);
			await ref.beginTrial!(HYPOTHESIS, ctx);
		});
	});
});

it("moves the bar when the best is measured again, and keeps what is simpler within the noise", async () => {
	const { agent, experiment } = await setUp({ ...INPUT, samples: 3 });
	await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
		const first = await ref.beginTrial!(HYPOTHESIS, ctx);
		const lucky = { ...KEPT, rounds: [[90], [104]], again: [106, 107, 108] };
		await assert.rejects(ref.finishTrial!({ token: first.token, ...lucky }, ctx), /only an improvement/);
		const report = { ...lucky, token: first.token, outcome: "reverted" as const, commit: "" };
		const { best, bestSpread } = await ref.finishTrial!(report, ctx);
		assert.deepEqual([best, bestSpread], [104, 2], "the median of its six runs; its own noise stays");
		await until(ref.trials!, (rows) => rows[1]?.value === 97 && rows[1].spread === 14, within("the noise", ctx));
		const second = await ref.beginTrial!(HYPOTHESIS, ctx);
		const cleanup = { ...KEPT, token: second.token, rounds: [[104], [106]], again: [103], simpler: true };
		const after = await ref.finishTrial!(cleanup, ctx);
		assert.deepEqual(
			[after.bestTrial, after.best],
			[2, 104],
			"what is only as good doesn't move the bar to its own value",
		);
	});
});

it("waits once the agent's turns bring no trial, and a person's Resume makes it go on", async () => {
	const { ann, agent, experiment } = await setUp();
	await k.holding(ann, k.pi, experiment, async (person, personCtx) => {
		await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
			const ended = (answered: boolean, runner = "worker-1", conversation = MAIN) =>
				ref.turnEnded!({ conversation, runner, answered }, ctx);
			const waits = (waiting: boolean, what: string) =>
				until(ref.experiment!, (now) => now.waiting === waiting, within(what, ctx));
			await ended(false, "worker-1", conversationKey(7 as never));
			assert.equal(ref.experiment!.value.waiting, false, "another conversation's turn");
			await ref.beginTrial!(HYPOTHESIS, ctx);
			await ended(false);
			assert.equal(ref.experiment!.value.running?.trial, 1, "a turn that began since runs it");
			await ended(false, "worker-2");
			await until(ref.experiment!, (now) => now.waiting && now.running === null, within("a worker that died", ctx));
			const { token } = await ref.beginTrial!(HYPOTHESIS, ctx);
			await waits(false, "the next trial");
			await ref.abandonTrial!({ token }, ctx);
			// No worker serves this session, so telling it to go on fails, and the experiment says that it waits.
			await ended(true);
			await waits(true, "an agent out of reach");
			await person.resumeLoop!({}, personCtx);
			await waits(true, "still out of reach");
			// Whatever the agent does next in the chat, an experiment that waits sends it nothing.
			await ended(true);
			assert.equal(ref.experiment!.value.waiting, true);
		});
	});
});

it("lets a subagent's trial outlive the turn, and ends the trial under way on a person's Stop", async () => {
	const { ann, agent, experiment } = await setUp();
	await k.holding(ann, k.pi, experiment, async (person, personCtx) => {
		await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
			const { token } = await ref.beginTrial!({ ...HYPOTHESIS, conversation: null }, ctx);
			await ref.turnEnded!({ conversation: MAIN, runner: "worker-2", answered: true }, ctx);
			await ref.finishTrial!({ token, ...KEPT }, ctx);
			const next = await ref.beginTrial!(HYPOTHESIS, ctx);
			assert.equal((await person.stopLoop!({}, personCtx)).running, null);
			await assert.rejects(ref.finishTrial!({ token: next.token, ...KEPT }, ctx), /given up/);
		});
	});
});

it("changes what trials may change only before the first one", async () => {
	const { agent, experiment } = await setUp();
	await k.holding(agent, k.pi, experiment, async (ref, ctx) => {
		const { scope, protect } = await ref.setLimits!({ scope: ["bench.sh"] }, ctx);
		assert.deepEqual([scope, protect], [["bench.sh"], []], "the scope lifts the protection");
		assert.deepEqual((await ref.setLimits!({ protect: ["data"] }, ctx)).scope, ["bench.sh"]);
		const { token } = await ref.beginTrial!(HYPOTHESIS, ctx);
		await ref.finishTrial!({ token, ...KEPT }, ctx);
		await assert.rejects(ref.setLimits!({ scope: [] }, ctx), /trials were recorded/);
	});
});

it("shows a Viewer the log and gives them nothing to change", async () => {
	const leo = await k.person("Leo");
	const { experiment } = await setUp();
	await k.role(k.pi, experiment, { kind: "person", person: leo.person }, "viewer");
	await k.holding(leo, k.pi, experiment, async (ref, ctx) => {
		await until(ref.trials!, (rows) => rows.length === 1, within("the baseline", ctx));
		assert.deepEqual([ref.stopLoop, ref.resumeLoop, ref.writeNote], [undefined, undefined, undefined]);
	});
});
