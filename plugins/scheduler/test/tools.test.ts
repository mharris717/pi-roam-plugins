// The agents' tools on a session's worker, called from code mode as a model calls them.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import type { RunRow, TaskId, TaskState } from "../contract.ts";
import { SCHEDULER } from "./place.ts";

let server: TestServer;
let h: TestHarness;
beforeEach(async () => {
	server = await testServer({ plugins: [TEST_MODEL_PROVIDER, SCHEDULER] }, context);
	h = await testHarness(server, { plugins: [SCHEDULER] }, context);
});
afterEach(async () => {
	await h?.close(context);
	await server?.close(context);
});

/** What the script `code` answers, run by the session's agent; its failure's text when `fails`. */
async function script(code: string, fails = false): Promise<unknown> {
	h.respond([
		fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
		fauxAssistantMessage("ok"),
	]);
	await h.ask("Go.", context);
	const result = h.results().at(-1)!;
	assert.equal(result.isError, fails, result.text);
	return fails ? result.text : JSON.parse(result.text.slice(result.text.indexOf("{")));
}

const NS = "tools.rcarmo__scheduler__task__";

it("makes, lists, changes, pauses, resumes and removes a task for its own session", async () => {
	const made = (await script(
		`return await ${NS}make({ name: "Digest", prompt: "Sum up.", timezone: "Europe/Lisbon",
			schedule: { kind: "cron", expression: "0 9 * * mon-fri" } })`,
	)) as { task: TaskId };
	const list = async () =>
		((await script(`return await ${NS}list({})`)) as { tasks: { task: TaskId; name: string; state: TaskState }[] })
			.tasks;
	const [task] = await list();
	assert.deepEqual([task!.task, task!.name, task!.state.session], [made.task, "Digest", h.session]);
	assert.ok(task!.state.nextAt! > Date.now());
	const id = JSON.stringify(made.task);
	await script(
		`return await ${NS}update({ task: ${id}, change: { prompt: "Shorter.", quietHours: { from: "08:00", to: "10:00", mode: "defer" } } })`,
	);
	const [changed] = await list();
	assert.equal(changed!.state.prompt, "Shorter.");
	assert.equal(changed!.state.nextAt! - task!.state.nextAt!, 3_600_000, "put off to ten");
	await script(`return await ${NS}pause({ task: ${id} })`);
	assert.equal((await list())[0]!.state.nextAt, null);
	assert.deepEqual(await script(`return await ${NS}resume({ task: ${id} })`), { nextAt: changed!.state.nextAt });
	assert.deepEqual(((await script(`return await ${NS}runs({ task: ${id} })`)) as { runs: RunRow[] }).runs, []);
	await script(`return await ${NS}remove({ task: ${id} })`);
	assert.deepEqual(await list(), []);
	assert.deepEqual(h.errors, []);
});

it("says what is wrong with a schedule, in words an agent can act on", async () => {
	const make = (rest: string) => script(`return await ${NS}make({ name: "Bad", prompt: "Go.", ${rest} })`, true);
	assert.match(
		String(await make('timezone: "UTC", schedule: { kind: "cron", expression: "61 * * * *" }')),
		/no minute/,
	);
	assert.match(String(await make('timezone: "Moon", schedule: { kind: "every", minutes: 5 }')), /IANA/);
	assert.match(
		String(await make('timezone: "UTC", schedule: { kind: "once", at: "2020-01-01T09:00" }')),
		/has passed/,
	);
	assert.match(
		String(
			await make(
				'timezone: "UTC", schedule: { kind: "cron", expression: "0 3 * * *" }, quietHours: { from: "22:00", to: "07:00", mode: "skip" }',
			),
		),
		/never runs/,
	);
});

it("takes a time so long from now, and answers when that is", async () => {
	await script(
		`return await ${NS}make({ name: "Later", prompt: "Go.", timezone: "UTC", schedule: { kind: "once", at: "+45m" } })`,
	);
	const { tasks } = (await script(`return await ${NS}list({})`)) as { tasks: { state: TaskState }[] };
	const ahead = tasks[0]!.state.nextAt! - Date.now();
	assert.ok(ahead > 44 * 60_000 && ahead <= 45 * 60_000, String(ahead));
});
