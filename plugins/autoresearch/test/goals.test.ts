// An experiment in a session with a goal (`rcarmo.goals`), on a real server with real session workers: the goal gives
// the agent its turns, and the experiment sends no reminders of its own.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, withTicks } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type Experiment, type ExperimentId, ExperimentKind } from "../contract.ts";
import { askAgent, call, experiment, gitRepository, written } from "./session.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const GOALS = fileURLToPath(new URL("../../goals/", import.meta.url));
const skip = !existsSync(GOALS) && "no Goals plugin here";

let t: TestServer;
let repo: string;
before(async () => {
	if (skip) return;
	repo = await gitRepository("autoresearch-goals");
	t = await testServer({ plugins: [ROOT, GOALS, TEST_MODEL_PROVIDER] }, context);
});
after(async () => {
	await t?.close(context);
	if (repo !== undefined) await rm(repo, { recursive: true, force: true });
});

const START = experiment(
	"start",
	"{ name: 'Size', objective: 'Shrink it.', command: 'echo METRIC v=1', metric: { name: 'v', direction: 'lower' } }",
);

/** The experiment that an agent answering with `script` starts, once it waits or is stopped. */
async function settled(script: readonly string[]): Promise<Experiment> {
	const { person, session } = await askAgent(t, repo, script);
	return t.host.root(
		async (ctx) => {
			const id = (await written(join(repo, "experiment.txt"), within("the experiment", ctx))) as ExperimentId;
			const ref = await ctx.get(ExperimentKind.contract, { workspace: session, thing: id });
			return until(
				withTicks(ref, "read")!.experiment,
				({ waiting, status }) => waiting || status === "stopped",
				within("the turn's end", ctx),
			);
		},
		context,
		{ principal: person },
	);
}

const KEEP_ID = `await tools.bash({ command: "echo " + x.experiment + " > experiment.txt" }); store("x", x.experiment);`;
const REMINDED = call(experiment("stop", "{ experiment: load('x'), summary: 'I was reminded.' }"));

it("sends no reminder while the session's goal waits for a person", { skip }, async () => {
	const block = `const { goal } = await tools.rcarmo__goals__goal__make({ name: 'Small', objective: 'Shrink it.' });
await tools.rcarmo__goals__goal__block({ goal, why: 'I need a decision.' });`;
	const view = await settled([call(`${START} ${KEEP_ID} ${block}`), "I need a decision.", REMINDED, "Stopped."]);
	assert.deepEqual([view.status, view.waiting], ["running", true]);
});

it("reminds the agent where the session has no goal", { skip }, async () => {
	const view = await settled([call(`${START} ${KEEP_ID}`), "Done for now.", REMINDED, "Stopped."]);
	assert.deepEqual([view.status, view.waiting], ["stopped", false]);
});
