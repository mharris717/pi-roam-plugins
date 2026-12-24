// An experiment that a subagent runs, on a real server with real session workers: what it is told to pass on.

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { askAgent, call, gitRepository, written } from "./session.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let repo: string;
before(async () => {
	repo = await gitRepository("autoresearch-subagent");
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
});
after(async () => {
	await t?.close(context);
	if (repo !== undefined) await rm(repo, { recursive: true, force: true });
});

/** Runs an experiment of one trial, and writes what it was told at its end to `told.json`. */
const EXPERIMENT = `const t = (verb, args) => tools['rcarmo__autoresearch__experiment__' + verb](args);
const { experiment, folder } = await t('start', { name: 'Size', objective: 'Shrink it.', maxTrials: 1, confirm: false,
	command: 'echo METRIC v=$(ls | wc -l)', metric: { name: 'v', direction: 'higher' } });
await tools.bash({ command: 'touch ' + folder + '/more' });
const { advice, outcome } = await t('record_run', { experiment, hypothesis: 'One more file' });
const { next, branch } = await t('stop', { experiment, summary: 'Done.' });
await tools.bash({ command: "cat > told.json <<'END'\\n" + JSON.stringify({ advice, outcome, next, branch }) + "\\nEND" });`;

async function told(script: readonly string[]): Promise<Record<string, string>> {
	await askAgent(t, repo, script);
	return JSON.parse(await written(join(repo, "told.json"), within("the experiment", context)));
}

it("has a subagent pass on that the merge is the person's, as the main agent never read it", async () => {
	const spawn = "await tools.pi__subagents__tools__spawn({ name: 'tuner', task: 'Shrink it.', wait: true });";
	const { advice, outcome, next, branch } = await told([call(spawn), call(EXPERIMENT), "Done.", "Done."]);
	assert.equal(outcome, "kept");
	for (const text of [advice!, next!]) {
		assert.match(text, /Never merge the branch/);
		assert.match(text, /end your answer to it with: "Nothing was merged\./);
		assert.ok(text.includes(`Merging \`${branch}\` is the person's decision`), text);
	}
});

it("tells the main agent only not to merge", async () => {
	const { advice, next } = await told([call(EXPERIMENT), "Done."]);
	for (const text of [advice!, next!]) {
		assert.match(text, /Never merge the branch/);
		assert.doesNotMatch(text, /The agent you work for/);
	}
});
