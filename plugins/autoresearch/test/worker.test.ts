// The agent's tools on a real worker: scripts through code mode, real git and real commands in a temporary repository.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, withTicks } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { ExperimentKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BUILT_IN = (name: string) =>
	fileURLToPath(new URL(`../../../../plugins/${name}`, import.meta.resolve("@earendil-works/pi-roam/v1")));

let t: TestServer;
let h: TestHarness;
/** A repository whose benchmark prints the number in `size.txt`, and whose checks refuse the word "broken". */
let repo: string;

const git = (...args: string[]) =>
	execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd: repo, encoding: "utf8" }).trim();

beforeEach(async () => {
	repo = await realpath(await mkdtemp(join(tmpdir(), "autoresearch-repo-")));
	git("init", "-q", "-b", "main");
	await writeFile(join(repo, "size.txt"), "100\n");
	await writeFile(
		join(repo, "bench.sh"),
		'touch leftover.log; echo "METRIC size=$(cat size.txt)"; echo "METRIC files=3"\n',
	);
	git("add", ".");
	git("commit", "-qm", "first");
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	const machine = await t.host.root(
		async (ctx) =>
			until(
				(await ctx.get(OneThing, { kind: ThisDevice.name })).thing,
				(id) => id !== "",
				within("This device", ctx),
			),
		context,
	);
	h = await testHarness(
		t,
		{
			plugins: [ROOT, BUILT_IN("environments"), BUILT_IN("tools")],
			location: { machine: machine as never, folder: ids.folder(repo) },
		},
		context,
	);
	openTurn();
});

afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await rm(repo, { recursive: true, force: true });
	}
});

// biome-ignore lint/suspicious/noExplicitAny: each case reads its own tool's answer
type Answer = any;

/** What `script` answered, which must be no error. */
function answerOf({ value, error }: Awaited<ReturnType<typeof script>>): Answer {
	assert.equal(error, undefined);
	return value;
}

/** The agent's next message, asked for; answered with a script's call. */
let asked: PromiseWithResolvers<(code: string) => void>;
/** Ends the turn: the agent's next message is its answer. */
let answer: () => void;

/** One turn for the whole test, as an agent works: its end would have the server wake the session's own worker. */
function openTurn(): void {
	asked = Promise.withResolvers();
	const step: Parameters<TestHarness["respond"]>[0][number] = (_request, options) =>
		new Promise((resolve, reject) => {
			options?.signal?.addEventListener("abort", () => reject(new Error("the test is over")));
			answer = () => resolve(fauxAssistantMessage("Done for now."));
			asked.resolve((code) =>
				resolve(fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" })),
			);
		});
	h.respond(Array.from({ length: 30 }, () => step));
	// Its harness closes with the turn still open.
	h.ask("Go on.", context).catch(() => {});
}

/** Runs `code` as the agent's script; answers what it returned, or the text of its error. */
async function script(code: string): Promise<{ readonly value?: Answer; readonly error?: string }> {
	const run = await asked.promise;
	asked = Promise.withResolvers();
	run(code);
	await asked.promise;
	const { text, isError } = h.results().at(-1)!;
	return isError ? { error: text } : { value: JSON.parse(text.slice(text.indexOf("{"))) };
}

const TOOLS = "const t = (verb, args) => tools['rcarmo__autoresearch__experiment__' + verb](args); ";
const START = {
	name: "Smaller size",
	objective: "Shrink it.",
	command: "sh bench.sh",
	metric: { name: "size", unit: "B", direction: "lower" },
};
const start = (extra: object = {}) =>
	script(`${TOOLS} return await t('start', ${JSON.stringify({ ...START, ...extra })});`);

/** Changes the worktree as an agent's bash would. */
const edit = (folder: string, change: string) => execFileSync("sh", ["-c", change], { cwd: folder });

it("measures the baseline in a worktree of its own, leaving the checkout as it was", async () => {
	await writeFile(join(repo, "size.txt"), "7\n");
	const { value, error } = await start();
	assert.equal(error, undefined);
	assert.deepEqual([value.baseline, value.trialsLeft], [100, 25], "from the last commit, not the uncommitted 7");
	assert.equal(git("status", "--short"), "M size.txt");
	assert.equal(git("branch", "--show-current"), "main");
	assert.deepEqual(value.included, []);
	assert.equal(value.folder, join(repo, ".autoresearch", value.branch.slice("autoresearch/".length)));
	assert.equal(existsSync(join(value.folder, "leftover.log")), false, "what the benchmark wrote is cleaned up");
});

it("keeps an improvement as a commit and reverts regressions, failures and failed checks", async () => {
	await writeFile(join(repo, "check.sh"), "! grep -q broken notes.txt 2>/dev/null\n");
	const { value: started } = await start({ include: ["check.sh"], checks: "sh check.sh" });
	const { experiment, folder, branch } = started;
	const record = async (change: string, hypothesis: string) => {
		edit(folder, change);
		return answerOf(
			await script(`${TOOLS} return await t('record_run', ${JSON.stringify({ experiment, hypothesis })});`),
		);
	};

	const kept = await record("echo 80 > size.txt; echo new > added.txt", "Drop the padding");
	assert.deepEqual([kept.trial, kept.outcome, kept.value, kept.best, kept.changePercent], [1, "kept", 80, 80, -20]);
	assert.equal(git("log", "-1", "--format=%s", branch), "Drop the padding");
	assert.equal(git("show", "--name-only", "--format=", branch), "added.txt\nsize.txt", "without the benchmark's file");

	const worse = await record("echo 90 > size.txt; echo x > stray.txt", "Add a cache");
	assert.deepEqual([worse.outcome, worse.best], ["reverted", 80]);
	assert.equal(existsSync(join(folder, "stray.txt")), false);
	assert.equal(readFileSync(join(folder, "size.txt"), "utf8"), "80\n");

	const failing = await record("rm size.txt", "Do without the size");
	assert.deepEqual([failing.outcome, failing.value], ["failed", null]);
	assert.match(failing.detail, /printed no line "METRIC size=/);

	const unchecked = await record("echo 10 > size.txt; echo broken > notes.txt", "Cut a corner");
	assert.deepEqual([unchecked.outcome, unchecked.value, unchecked.best], ["checks-failed", 10, 80]);

	const committed = await record(
		"echo 70 > size.txt; git -c user.name=A -c user.email=a@a commit -qam own",
		"Commit it myself",
	);
	assert.equal(committed.outcome, "kept");
	assert.equal(
		git("log", "--format=%s", `main..${branch}`).split("\n").length,
		3,
		"one commit per kept trial, and the included files",
	);

	const { value: status } = await script(
		`${TOOLS} await t('note', ${JSON.stringify({ experiment, trial: 2, text: "Caches cost space" })}); ` +
			`return await t('status', ${JSON.stringify({ experiment, last: 4 })});`,
	);
	assert.deepEqual(
		status.trials.map(({ outcome }: { outcome: string }) => outcome),
		["reverted", "failed", "checks-failed", "kept"],
	);
	assert.equal(status.trials[0].note, "Caches cost space");
	assert.deepEqual(
		status.trials[0].secondary.find(({ name }: { name: string }) => name === "files"),
		{ name: "files", value: 3 },
	);
	assert.equal(status.experiment.best, 70);
	assert.deepEqual(h.errors, []);
});

it("takes an ignored file only where it is named itself", async () => {
	await writeFile(join(repo, ".gitignore"), "*.secret\nbuild/\n");
	execFileSync(
		"sh",
		["-c", "mkdir -p data build; echo x > data/a.txt; echo x > data/key.secret; echo x > build/b.txt"],
		{
			cwd: repo,
		},
	);
	const { value } = await start({ include: ["data", "build/b.txt"] });
	assert.deepEqual(value.included, ["build/b.txt", "data/a.txt"]);
	assert.equal(git("diff", "--name-only", "main", value.branch), "build/b.txt\ndata/a.txt");
	assert.equal(git("diff", "--cached", "--name-only"), "");
});

it("measures the best again beside a gain, and takes a faster machine for noise", async () => {
	// Each run is 10 lower than the one before, whatever the code: a machine that gets faster.
	const bench =
		'n=$(cat /tmp/N 2>/dev/null || echo 0); echo $((n + 1)) > /tmp/N; echo "METRIC size=$(($(cat size.txt) - 10 * n))"\n';
	const counter = join(repo, "..", `count-${repo.split("-").at(-1)}`);
	await writeFile(join(repo, "bench.sh"), bench.replaceAll("/tmp/N", counter));
	try {
		const { value: started } = await start({ include: ["bench.sh"], metric: { name: "size", direction: "lower" } });
		const record = async (change: string) => {
			edit(started.folder, change);
			const call = JSON.stringify({ experiment: started.experiment, hypothesis: "Try" });
			return answerOf(await script(`${TOOLS} return await t('record_run', ${call});`));
		};
		const same = await record("echo x > unused.txt");
		assert.equal(same.outcome, "reverted");
		assert.match(same.detail, /within the noise.*measured again/);
		assert.equal(existsSync(join(started.folder, "unused.txt")), false);
		await rm(counter);
		const real = await record("echo 10 > size.txt; echo x > part.txt");
		assert.equal(real.outcome, "kept");
		assert.equal(git("show", "--name-only", "--format=", started.branch), "part.txt\nsize.txt");
		assert.equal(readFileSync(join(started.folder, "size.txt"), "utf8"), "10\n");
	} finally {
		await rm(counter, { force: true });
	}
});

it("refuses a trial that changes what measures it, or lies outside the scope, leaving the change there", async () => {
	const { value: started } = await start({ scope: ["./size.txt", "src/"] });
	assert.deepEqual(started.protect, ["bench.sh"], "the file the command names");
	const { experiment, folder } = started;
	const record = () =>
		script(`${TOOLS} return await t('record_run', ${JSON.stringify({ experiment, hypothesis: "Win" })});`);
	edit(folder, "echo 'echo METRIC size=1' > bench.sh");
	const { error: refusal } = await record();
	assert.match(refusal!, /must not change bench\.sh/);
	assert.match(refusal!, /`set_limits` with every file you tune in `scope`/);
	const cached = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: folder, encoding: "utf8" });
	assert.equal(cached, "", "nothing is left staged");
	assert.equal(readFileSync(join(folder, "bench.sh"), "utf8"), "echo METRIC size=1\n");
	const undo = /`(git checkout [^`]+)`/.exec(refusal!)![1];
	edit(folder, `${undo} 2>/dev/null; echo 50`.replace(/echo 50$/, "echo 50 > size.txt; echo x > other.txt"));
	assert.match(
		(await record()).error!,
		/must not change other\.txt, which lies outside the experiment's scope.*delete other\.txt/,
	);
	edit(folder, "rm other.txt; mkdir src; echo x > src/new.txt");
	const { value } = await record();
	assert.deepEqual([value.trial, value.outcome], [1, "kept"], "the refused ones were no trials");
	assert.match((await start({ protect: ["../x"] })).error!, /below where you work/);
	assert.equal(git("branch", "--list", "autoresearch/*").split("\n").length, 1);
});

it("tunes the script it runs once that is in the scope", async () => {
	const { value: started } = await start();
	const { experiment, folder } = started;
	const { value: limits } = await script(
		`${TOOLS} return await t('set_limits', ${JSON.stringify({ experiment, scope: ["./bench.sh"] })});`,
	);
	assert.deepEqual(limits, { scope: ["bench.sh"], protect: [] });
	edit(folder, "echo 'echo METRIC size=1' > bench.sh");
	const call = JSON.stringify({ experiment, hypothesis: "Tune it" });
	assert.equal(answerOf(await script(`${TOOLS} return await t('record_run', ${call});`)).outcome, "kept");
});

it("reverts a gain that breaks a guard, and keeps a simpler change that is as good", async () => {
	const guard = { name: "files", direction: "lower", tolerance: 0 };
	assert.match((await start({ guards: [{ ...guard, name: "rss" }] })).error!, /printed no `METRIC rss=/);
	const bench = 'echo "METRIC size=$(cat size.txt)"; echo "METRIC files=$(ls | wc -l | tr -d " ")"\n';
	await writeFile(join(repo, "bench.sh"), bench);
	const { value: started } = await start({ guards: [guard], include: ["bench.sh"] });
	const { experiment, folder } = started;
	const record = async (change: string, trial: object) => {
		edit(folder, change);
		return answerOf(
			await script(`${TOOLS} return await t('record_run', ${JSON.stringify({ experiment, ...trial })});`),
		);
	};
	const split = await record("echo 10 > size.txt; echo x > part.txt", { hypothesis: "Split it" });
	assert.deepEqual([split.outcome, split.detail], ["reverted", "files is 3, but must be at most 2."]);
	const again = await record("echo 11 > size.txt; echo x > part.txt", { hypothesis: "split it." });
	assert.equal(again.advice, "Trial 1 tried this already: reverted.");
	const same = await record("printf 100 > size.txt", { hypothesis: "No newline" });
	assert.equal(same.outcome, "reverted");
	const simpler = await record("printf 100 > size.txt", { hypothesis: "Drop the newline", simpler: true });
	assert.deepEqual([simpler.outcome, simpler.best], ["kept", 100]);
	assert.deepEqual(h.errors, []);
});

it("refuses a trial with nothing changed, giving the trial back", async () => {
	const { value: started } = await start();
	const call = JSON.stringify({ experiment: started.experiment, hypothesis: "Nothing" });
	const { error } = await script(`${TOOLS} return await t('record_run', ${call});`);
	assert.match(error!, /nothing changed/);
	const { value } = await script(`${TOOLS} return await t('status', { experiment: '${started.experiment}' });`);
	assert.deepEqual([value.experiment.running, value.experiment.trials], [null, 0]);
});

it("never reverts anything but its own worktree on its own branch", async () => {
	const { value: started } = await start();
	const { experiment, folder } = started;
	edit(folder, "git checkout -q -b elsewhere; echo 1 > size.txt");
	const call = JSON.stringify({ experiment, hypothesis: "On another branch" });
	const { error } = await script(`${TOOLS} return await t('record_run', ${call});`);
	assert.match(error!, /is on elsewhere/);
	assert.equal(readFileSync(join(folder, "size.txt"), "utf8"), "1\n", "left as it was");
});

it("makes nothing when the baseline fails, and says why", async () => {
	const { error } = await start({ command: "sh missing.sh" });
	assert.match(error!, /the baseline failed/);
	assert.match(error!, /include/);
	assert.equal(git("branch", "--list", "autoresearch/*"), "");
	assert.equal(git("worktree", "list").split("\n").length, 1);
	const unprinted = await start({ command: "echo METRIC other=1" });
	assert.match(unprinted.error!, /METRIC size=<number>/);
	const slow = await start({ command: "sleep 30", timeoutSeconds: 1 });
	assert.match(slow.error!, /longer than 1 s/);
	assert.deepEqual(h.errors, []);
});

it("takes the wall time as its metric, the median of its samples", async () => {
	const metric = { name: "seconds", unit: "s", direction: "lower" };
	const { value } = await start({ command: "sleep 0.1", metric, samples: 3 });
	assert.ok(value.baseline >= 0.1 && value.baseline < 5, String(value.baseline));
});

it("stops with the branch kept, refuses to drop an unrecorded change, and resumes from the best", async () => {
	const { value: started } = await start();
	const { experiment, folder, branch } = started;
	edit(folder, "echo 60 > size.txt");
	await script(`${TOOLS} return await t('record_run', ${JSON.stringify({ experiment, hypothesis: "Halve it" })});`);
	edit(folder, "echo 50 > size.txt");
	const stop = (extra: object) =>
		script(`${TOOLS} return await t('stop', ${JSON.stringify({ experiment, summary: "Smaller", ...extra })});`);
	assert.match((await stop({})).error!, /no trial recorded/);
	const { value: stopped } = await stop({ discard: true });
	assert.deepEqual([stopped.best, stopped.bestTrial, stopped.worktree], [60, 1, "removed"]);
	assert.match(stopped.next, /^Never merge the branch/);
	assert.equal(existsSync(join(repo, ".autoresearch")), false);
	const late = await script(
		`${TOOLS} return await t('record_run', ${JSON.stringify({ experiment, hypothesis: "x" })});`,
	);
	assert.match(late.error!, /stopped; resume it first/);
	assert.equal(git("show", `${branch}:size.txt`), "60");

	const { value: resumed } = await script(`${TOOLS} return await t('resume', { experiment: '${experiment}' });`);
	assert.deepEqual([resumed.folder, resumed.best], [folder, 60]);
	assert.equal(readFileSync(join(folder, "size.txt"), "utf8"), "60\n");
});

it("runs nothing where the agents' bash is switched off", async () => {
	const { value: started } = await start();
	const store = await thingsStore(t.host, context);
	const by = { kind: "person", person: (await owner(t, context)).person } as const;
	const input = { disabled: ["bash"] };
	const thing = await store.make(
		{ kind: CodingToolsKind.name, workspace: h.workspace, name: "No bash", input, by } as never,
		context,
	);
	await h.held(thing, () => true, within("the coding tools", context));
	assert.match((await start()).error!, /bash is switched off/);
	edit(started.folder, "echo 1 > size.txt");
	const call = JSON.stringify({ experiment: started.experiment, hypothesis: "Without bash" });
	assert.match((await script(`${TOOLS} return await t('record_run', ${call});`)).error!, /bash is switched off/);
});

it("goes by the turn's end also in a worker that started since the experiment did", async () => {
	const { value: started } = await start();
	asked = Promise.withResolvers();
	await h.restart(context);
	await asked.promise;
	answer();
	// The session's own worker, which this harness stands in for, gets the reminders; its agent runs no trial.
	const view = await t.host.root(
		async (ctx) => {
			const ref = await ctx.get(ExperimentKind.contract, { workspace: h.workspace, thing: started.experiment });
			return until(withTicks(ref, "read")!.experiment, ({ waiting }) => waiting, within("the wait", ctx));
		},
		context,
		{ principal: await owner(t, context) },
	);
	assert.equal(view.status, "running");
});
