// A goal with an agent on a faux model, on a real server and a real worker: the turns it is given, what ends them, and
// what the worker does with a Stop, a limit and a restart.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Context,
	BACKGROUND_CONTEXT as context,
	type Reference,
	sleep,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner,
	refused,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type AssistantMessage,
	collapseSystemMessages,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	LiveDoc,
	type Message,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { type GoalId, type GoalInput, GoalKind, GoalTurn, type GoalView } from "../contract.ts";
import { PlanWriter } from "./plan-stub/contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** A stand-in for the Plan plugin, in a folder of its own: a plugin never lies inside another. */
async function planStub(): Promise<string> {
	const folder = await mkdtemp(join(tmpdir(), "goals-plan-"));
	await cp(fileURLToPath(new URL("./plan-stub/", import.meta.url)), folder, { recursive: true });
	await cp(join(ROOT, "plan-contract.ts"), join(folder, "plan-contract.ts"));
	const description = "Serves the Plan plugin's contract with a plan the test writes.";
	const manifest = { name: "rcarmo.plan", version: "0.0.0", title: "Plan stand-in", description };
	await writeFile(join(folder, "plugin.json"), JSON.stringify(manifest));
	return folder;
}

// One server for the file: each case has a session, and so a worker, of its own. The worker runs in this process, so the
// server's runner is left out (it would start a second one; the real pair is in `session.test.ts`).
let plan: string;
let t: TestServer;
let h: TestHarness;
before(async () => {
	plan = await planStub();
	t = await testServer({ plugins: [ROOT, plan, TEST_MODEL_PROVIDER], leaveOut: ["runner"] }, context);
});
after(async () => {
	await t?.close(context);
	await rm(plan, { recursive: true, force: true });
});
beforeEach(async () => {
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	await h?.close(context);
	assert.deepEqual([h.errors, t.errors], [[], []]);
});

/** Makes a goal in the session as the machine's owner; answers its id. */
async function goalOf(input: GoalInput): Promise<GoalId> {
	const person = await owner(t, context);
	const things = await thingsStore(t.host, context);
	const made = await things.make(
		{
			workspace: h.workspace,
			kind: GoalKind.name,
			name: "Ship it",
			input,
			by: { kind: "person", person: person.person },
		},
		context,
	);
	return made as GoalId;
}

/** Runs `use` with the goal as the machine's owner holds it. */
async function steering<T>(
	goal: GoalId,
	use: (goal: NonNullable<ReturnType<typeof steer>>, ctx: Context) => Promise<T>,
): Promise<T> {
	return t.host.root(
		async (ctx) => use(steer(await ctx.get(GoalKind.contract, { workspace: h.workspace, thing: goal }))!, ctx),
		context,
		{ principal: await owner(t, context) },
	);
}
const steer = (ref: Reference<typeof GoalKind.contract>) => withTicks(ref, "read", "steer");

/** The goal once `when` holds. */
const goalWhen = (goal: GoalId, what: string, when: (goal: GoalView) => boolean) =>
	steering(goal, (held, ctx) => until(held.goal, when, within(what, ctx)));

/** Waits until the goal's row, as lists show it, says `attention`. */
const attentionOf = (goal: GoalId, attention: "needs-you" | "none") =>
	t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const waiting = within(`the row to say ${attention}`, ctx);
		while ((await things.factsOf({ rows: [goal] }, waiting))[0]?.attention !== attention) await sleep(50, waiting);
	}, context);

const says = (text: string) => fauxAssistantMessage([fauxText(text)]);
/** A request as the model gets it. */
type Asked = { readonly messages: readonly Message[] };
/** What request `asked` tells of goals, oldest first. */
const told = ({ messages }: Asked): string[] =>
	messages.flatMap(({ role, content }) =>
		role === "user" && typeof content === "string" && content.startsWith("<goal>") ? [content] : [],
	);

/** An answer whose script calls the goal tool `verb` with `args` (the goal as the request last names it). */
const calls = (verb: string, args: object) => (asked: Asked) => {
	const goal = /(?:id|goal) `([^`]+)`/.exec(told(asked).at(-1) ?? "")?.[1];
	const code = `return await tools.rcarmo__goals__goal__${verb}(${JSON.stringify({ goal, ...args })});`;
	return fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
};
const checkpoint = (summary: string, progress = true) => calls("checkpoint", { progress, summary });

/** An answer the model is still writing until `finish` is called, or its request is given up. */
function held(message: AssistantMessage) {
	const asked = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const step: FauxResponseStep = async (_context, options) => {
		asked.resolve();
		const given = Promise.withResolvers<void>();
		options?.signal?.addEventListener("abort", () => given.resolve(), { once: true });
		await Promise.race([finish.promise, given.promise]);
		return message;
	};
	return { step, asked: asked.promise, finish: finish.resolve };
}

/** The turns' inputs in the transcript, oldest first: each its number and what the model read. */
async function turnsPlaced(): Promise<{ turn: number; text: string }[]> {
	const { durable } = await h.harness(context);
	const { items } = await durable.commit(
		(tx) => tx.scanEntries({ conversationId: ROOT_CONVERSATION_ID, order: "ascending" }, 200),
		context,
	);
	return items
		.filter(({ kind }) => kind === GoalTurn.kind)
		.map(({ data, model }) => ({
			turn: (data as { drawn: { turn: number } }).drawn.turn,
			text: JSON.stringify(model?.[0]?.content),
		}));
}

const writePlan = (steps: readonly { step: string; status: "pending" | "in_progress" | "completed" }[]) =>
	t.host.root(
		async (ctx) => (await ctx.get(PlanWriter, { session: h.session })).write({ steps: [...steps] }, ctx),
		context,
	);

describe("a goal's turns", () => {
	it("go on by themselves until the agent completes it", async () => {
		h.respond([
			checkpoint("Wrote the parser"),
			says("Parser done."),
			checkpoint("Wrote its tests"),
			says("Tests done."),
			calls("complete", { evidence: "All 12 tests pass" }),
			says("Done."),
		]);
		const goal = await goalOf({ objective: "Ship the <parser>", rubric: "All tests pass", tokens: 1_000_000 });
		const view = await goalWhen(goal, "the goal complete", (now) => now.status === "complete" && !now.working);
		assert.deepEqual([view.reason, view.turns, view.strikes, view.note], ["evidence", 3, 0, "All 12 tests pass"]);
		assert.ok(view.tokens > 0, "it counted tokens");
		const turns = await turnsPlaced();
		assert.deepEqual(
			turns.map(({ turn }) => turn),
			[1, 2, 3],
		);
		assert.match(turns[1]!.text, /turn 2 of 20/);
		assert.match(turns[1]!.text, /Last checkpoint: Wrote the parser/);
	});

	it("tell the agent the goal once and what changes of it, leaving every message before as it was", async () => {
		const requests: { sent: string[]; told: string[] }[] = [];
		/** `answer`, with its request kept as a model gets it that takes no system message mid-conversation. */
		const seen =
			(answer: AssistantMessage | ((asked: Asked) => AssistantMessage)): FauxResponseStep =>
			(asked) => {
				const { messages } = collapseSystemMessages(asked);
				requests.push({ sent: messages.map((each) => JSON.stringify(each)), told: told(asked) });
				return typeof answer === "function" ? answer(asked) : answer;
			};
		h.respond([seen(says("Hello."))]);
		await h.ask("Hi", context);

		const slow = held(says("Two."));
		h.respond([
			seen(calls("checkpoint", { progress: true, summary: "One" })),
			seen(says("One.")),
			seen(calls("checkpoint", { progress: true, summary: "Two" })),
			slow.step,
		]);
		const goal = await goalOf({ objective: "Ship the </objective> parser", rubric: "Tests pass" });
		await slow.asked;
		await steering(goal, (it, ctx) => it.edit({ objective: "Ship the lexer" }, ctx));
		h.respond([
			seen(calls("checkpoint", { progress: true, summary: "Three" })),
			async (asked) => {
				await steering(goal, (it, ctx) => it.pause(ctx));
				return (seen(says("Three.")) as (asked: Asked) => AssistantMessage)(asked);
			},
		]);
		slow.finish();
		await goalWhen(goal, "the goal paused", (now) => now.status === "paused" && !now.working);
		h.respond([seen(says("Paused.")), seen(says("Still."))]);
		await h.ask("How far are you?", context);
		await h.ask("And now?", context);
		h.respond([seen(calls("complete", { evidence: "It is there" })), seen(says("Done."))]);
		await steering(goal, (it, ctx) => it.resume(ctx));
		await goalWhen(goal, "the goal complete", (now) => now.status === "complete" && !now.working);

		const all = requests.at(-1)!.told;
		assert.deepEqual(
			requests.map((request) => request.told.length),
			[0, 1, 1, 1, 2, 2, 3, 3, 4, 5],
			"each told once",
		);
		assert.match(all[0]!, /Ship the &lt;\/objective&gt; parser[\s\S]*<complete_when>\nTests pass/);
		assert.match(all[1]!, /Ship the lexer/);
		assert.match(all[2]!, /People paused the goal/);
		assert.match(all[3]!, /Ship the lexer/);
		assert.match(all[4]!, /is complete/);
		for (const [index, { sent }] of requests.entries()) {
			const before = requests[index - 1]?.sent ?? [];
			assert.deepEqual(sent.slice(0, before.length), before, `request ${index} keeps what the one before it had`);
		}
	});

	it("stop after three in a row without progress, however often the same thing is reported", async () => {
		h.respond([
			checkpoint("Read the code"),
			says("One."),
			checkpoint("Read the code"),
			says("Two."),
			checkpoint("Still thinking", false),
			says("Three."),
			says("Four."),
		]);
		const goal = await goalOf({ objective: "Ship it" });
		const view = await goalWhen(goal, "the goal blocked", (now) => now.status === "blocked");
		assert.deepEqual([view.reason, view.turns, view.strikes], ["no_progress", 4, 3]);
		assert.match((await turnsPlaced())[3]!.text, /The last 2 turns reported no progress. After 1 more/);
	});

	it("stop when a model fails turn after turn, saying why", async () => {
		const failing = fauxAssistantMessage([], { stopReason: "error", errorMessage: "The provider is gone" });
		h.respond([failing, failing, failing]);
		const goal = await goalOf({ objective: "Ship it" });
		const view = await goalWhen(goal, "the goal blocked", (now) => now.status === "blocked");
		assert.deepEqual([view.reason, view.turns], ["no_progress", 3]);
		assert.match(view.note, /The provider is gone/);
	});

	it("stop at the turn limit, the last one finished", async () => {
		h.respond([checkpoint("Step one"), says("One."), checkpoint("Step two"), says("Two."), says("Never.")]);
		const goal = await goalOf({ objective: "Ship it", turns: 2 });
		const view = await goalWhen(goal, "the limit", (now) => now.status === "budget_limited");
		assert.deepEqual([view.reason, view.turns, view.working, view.note], ["turns", 2, false, "Step two"]);
		assert.match((await turnsPlaced())[1]!.text, /This is the last turn/);
	});

	it("are cut off at the token limit", async () => {
		const slow = held(says("Never said."));
		// The first request alone reads more than a thousand tokens; the second one is given up.
		h.respond([checkpoint("Read a lot"), slow.step]);
		const goal = await goalOf({ objective: "Ship it", tokens: 1_000 });
		const view = await goalWhen(goal, "the limit", (now) => now.status === "budget_limited" && !now.working);
		assert.deepEqual([view.reason, view.turns], ["tokens", 1]);
		assert.ok(view.tokens >= 1_000);
		await attentionOf(goal, "needs-you");
		const { durable } = await h.harness(context);
		assert.equal((await durable.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context))?.run, undefined);
	});

	it("make way for what waited behind them when they are cut off", async () => {
		const slow = held(says("Never said."));
		h.respond([slow.step, says("On it.")]);
		const goal = await goalOf({ objective: "Ship it" });
		await slow.asked;
		const { durable } = await h.harness(context);
		const conversation = (await durable.conversation(ROOT_CONVERSATION_ID, context))!;
		// As a plugin sends one: a Stop leaves it queued.
		const waiting = await conversation.submit(
			{ type: "input", content: "And the news?", whenBusy: "followUp", onAbort: "keep" },
			context,
		);
		await steering(goal, (it, ctx) => it.stop(ctx));
		assert.equal((await waiting.wait(within("the message answered", context))).status, "done");
		assert.equal((await turnsPlaced()).length, 1);
	});

	it("may report once a person paused them, and are still cut off at the token limit", async () => {
		const slow = held(says("Never said."));
		let goal: GoalId | undefined;
		let reported = "";
		const placed = Promise.withResolvers<GoalId>();
		h.respond([
			async (asked) => {
				goal = await placed.promise;
				await steering(goal, (it, ctx) => it.pause(ctx));
				return calls("checkpoint", { progress: true, summary: "Half of it" })(asked);
			},
			async (asked) => {
				reported = h.results().at(-1)!.text;
				const { tokens } = await goalWhen(goal!, "the first request counted", (now) => now.tokens >= 1_000);
				await steering(goal!, (it, ctx) => it.edit({ tokens: tokens + 1 }, ctx));
				return calls("read", {})(asked);
			},
			slow.step,
		]);
		placed.resolve(await goalOf({ objective: "Ship it" }));
		const view = await goalWhen(await placed.promise, "the cut", (now) => now.reason === "tokens" && !now.working);
		assert.deepEqual([view.status, view.turns, view.note], ["budget_limited", 1, "Half of it"]);
		assert.match(reported, /Script completed/);
		const { durable } = await h.harness(context);
		assert.equal((await durable.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context))?.run, undefined);
	});

	it("wait for a person's own run to end", async () => {
		const persons = held(says("An answer."));
		h.respond([persons.step, calls("complete", { evidence: "Done" }), says("Done.")]);
		const asked = h.ask("Something else first", context);
		await persons.asked;
		const goal = await goalOf({ objective: "Ship it" });
		await goalWhen(goal, "the count to start", (now) => now.status === "active");
		assert.equal((await turnsPlaced()).length, 0);
		persons.finish();
		assert.equal((await asked).status, "done");
		const view = await goalWhen(goal, "the goal complete", (now) => now.status === "complete");
		assert.equal(view.turns, 1);
	});
});

describe("what people do to a goal", () => {
	it("Pause lets the turn finish and starts no other; Resume goes on", async () => {
		const slow = held(says("One."));
		h.respond([checkpoint("Step one"), slow.step, calls("complete", { evidence: "Done" }), says("Done.")]);
		const goal = await goalOf({ objective: "Ship it" });
		await slow.asked;
		await steering(goal, (held, ctx) => held.pause(ctx));
		const paused = await goalWhen(goal, "paused", (now) => now.status === "paused");
		assert.deepEqual([paused.reason, paused.working], ["person", true]);
		slow.finish();
		const quiet = await goalWhen(goal, "the turn over", (now) => !now.working);
		assert.deepEqual([quiet.status, quiet.turns], ["paused", 1]);
		await steering(goal, (held, ctx) => held.resume(ctx));
		assert.equal((await goalWhen(goal, "complete", (now) => now.status === "complete")).turns, 2);
	});

	it("Stop cuts the turn off for good", async () => {
		const slow = held(says("Never said."));
		h.respond([slow.step]);
		const goal = await goalOf({ objective: "Ship it" });
		await slow.asked;
		await steering(goal, (held, ctx) => held.stop(ctx));
		const view = await goalWhen(goal, "the turn over", (now) => !now.working);
		assert.deepEqual([view.status, view.reason, view.turns], ["stopped", "person", 1]);
		await refused(
			steering(goal, (held, ctx) => held.resume(ctx)),
			"invalid",
			"refusedFinished",
		);
	});

	it("a Stop in the session's composer pauses the goal", async () => {
		const slow = held(says("Never said."));
		h.respond([slow.step]);
		const goal = await goalOf({ objective: "Ship it" });
		await slow.asked;
		await stopConversation(await h.harness(context), conversationKey(ROOT_CONVERSATION_ID), context);
		const view = await goalWhen(goal, "paused", (now) => now.status === "paused" && !now.working);
		assert.deepEqual([view.reason, view.strikes], ["interrupted", 0]);
		h.respond([calls("complete", { evidence: "Done" }), says("Done.")]);
		await steering(goal, (held, ctx) => held.resume(ctx));
		assert.equal((await goalWhen(goal, "complete", (now) => now.status === "complete")).turns, 2);
	});

	it("a Stop pauses it also while the agent answers something else between two turns", async () => {
		const other = held(says("Never said."));
		h.respond([other.step]);
		const asked = h.ask("Something else first", context);
		await other.asked;
		const goal = await goalOf({ objective: "Ship it" });
		await goalWhen(goal, "the count to start", (now) => now.tokens > 0 || now.status === "active");
		// The driver has looked once it holds the goal.
		await sleep(1_000, context);
		await stopConversation(await h.harness(context), conversationKey(ROOT_CONVERSATION_ID), context);
		await asked;
		const view = await goalWhen(goal, "paused", (now) => now.status === "paused");
		assert.deepEqual([view.reason, view.working, view.turns], ["interrupted", false, 0]);
		h.respond([calls("complete", { evidence: "Done" }), says("Done.")]);
		await steering(goal, (held, ctx) => held.resume(ctx));
		assert.equal((await goalWhen(goal, "complete", (now) => now.status === "complete")).turns, 1);
	});

	it("removing the goal cuts its turn off", async () => {
		const slow = held(says("Never said."));
		h.respond([slow.step, says("Hello.")]);
		const goal = await goalOf({ objective: "Ship it" });
		await slow.asked;
		await (await thingsStore(t.host, context)).remove({ thing: goal, workspace: h.workspace }, context);
		const { durable } = await h.harness(context);
		await (await durable.conversation(ROOT_CONVERSATION_ID, context))!.waitForIdle(context);
		assert.equal((await turnsPlaced()).length, 1);
		assert.equal((await h.ask("Hi", context)).status, "done");
	});
});

describe("the agent's tools", () => {
	it("hears of a Stop once blocked, and that people may still ask for the work", async () => {
		h.respond([calls("block", { why: "I need the deploy key" }), says("Waiting.")]);
		const goal = await goalOf({ objective: "Ship it" });
		await goalWhen(goal, "blocked", (now) => now.status === "blocked" && !now.working);
		const heard: string[][] = [];
		const seen = (asked: Asked) => {
			heard.push(told(asked).slice(1));
			return says("Fine.");
		};
		h.respond([seen, seen, seen]);
		await h.ask("What key?", context);
		await steering(goal, (it, ctx) => it.stop(ctx));
		await h.ask("Do it after all", context);
		await h.ask("Thanks", context);
		assert.deepEqual(
			heard.map((each) => each.length),
			[1, 2, 2],
		);
		assert.match(heard[0]![0]!, /is blocked until a person helps/);
		assert.match(heard[1]![1]!, /was stopped\..*don't work on it unless a person asks you to/);
	});

	it("complete ends a blocked goal once a person answers in the chat", async () => {
		h.respond([calls("block", { why: "I need the deploy key" }), says("Waiting.")]);
		const goal = await goalOf({ objective: "Ship it" });
		await goalWhen(goal, "blocked", (now) => now.status === "blocked" && !now.working);
		let read = "";
		h.respond([
			(asked: Asked) => {
				read = JSON.stringify(told(asked));
				return calls("complete", { evidence: "Deployed with the key" })(asked);
			},
			says("Done."),
		]);
		await h.ask("The key is in the vault now, finish it", context);
		const view = await goalWhen(goal, "complete", (now) => now.status === "complete");
		assert.deepEqual([view.note, view.turns], ["Deployed with the key", 1]);
		assert.match(read, /If people have you finish it in the chat, do/);
	});

	it("block waits for a person", async () => {
		h.respond([calls("block", { why: "I need the deploy key" }), says("Waiting.")]);
		const goal = await goalOf({ objective: "Ship it" });
		const view = await goalWhen(goal, "blocked", (now) => now.status === "blocked" && !now.working);
		assert.deepEqual([view.reason, view.note, view.turns], ["agent", "I need the deploy key", 1]);
		await attentionOf(goal, "needs-you");
		h.respond([calls("complete", { evidence: "Deployed" }), says("Done.")]);
		await steering(goal, (it, ctx) => it.resume(ctx));
		await attentionOf(goal, "none");
	});

	it("make a goal when asked, never a second one, nor one without a turn limit", async () => {
		const make = (args: object) =>
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: `return await tools.rcarmo__goals__goal__make(${JSON.stringify({ name: "G", objective: "Ship it", ...args })});`,
					}),
				],
				{ stopReason: "toolUse" },
			);
		const answers: string[] = [];
		const noted = (step: AssistantMessage) => () => {
			answers.push(h.results().at(-1)!.text);
			return step;
		};
		h.respond([
			make({ turns: null }),
			noted(make({ turns: 3 })),
			noted(make({})),
			noted(says("Made.")),
			calls("complete", { evidence: "Done" }),
			says("Done."),
		]);
		await h.ask("Set yourself a goal", context);
		assert.match(answers[0]!, /only a person can set a goal without a turn limit/);
		const goal = /"goal":"([^"]+)"/.exec(answers[1]!)![1] as GoalId;
		assert.match(answers[2]!, /already has an unfinished goal/);
		const view = await goalWhen(goal, "complete", (now) => now.status === "complete");
		assert.deepEqual([view.limits.turns, view.turns], [3, 1]);
	});
});

describe("with a plan", () => {
	it("names its open steps, counts a finished one as progress and refuses to complete before the last", async () => {
		await writePlan([
			{ step: "Write the parser", status: "in_progress" },
			{ step: "Write the docs", status: "pending" },
		]);
		let refusal = "";
		h.respond([
			calls("complete", { evidence: "Looks fine" }),
			async () => {
				refusal = h.results().at(-1)!.text;
				await writePlan([
					{ step: "Write the parser", status: "completed" },
					{ step: "Write the docs", status: "pending" },
				]);
				return says("Parser done.");
			},
			async () => {
				await writePlan([
					{ step: "Write the parser", status: "completed" },
					{ step: "Write the docs", status: "completed" },
				]);
				return says("Docs done.");
			},
			calls("complete", { evidence: "Both steps are done" }),
			says("Done."),
		]);
		const goal = await goalOf({ objective: "Ship it" });
		const view = await goalWhen(goal, "complete", (now) => now.status === "complete");
		assert.match(refusal, /still has open steps/);
		assert.match(refusal, /Write the parser \(in progress\)/);
		assert.deepEqual([view.turns, view.strikes], [3, 0]);
		const turns = await turnsPlaced();
		assert.match(turns[0]!.text, /Plan: 0 of 2 steps done/);
		assert.match(turns[1]!.text, /Plan: 1 of 2 steps done. Open:.*Write the docs/);
	});

	it("completes past the steps the agent names as other work", async () => {
		const plan = [
			{ step: "Add the license", status: "in_progress" },
			{ step: "Book the venue", status: "pending" },
			{ step: "Order  the badges", status: "in_progress" },
		] as const;
		const after = [{ ...plan[0], status: "completed" as const }, plan[1], plan[2]];
		await writePlan(plan);
		const refusals: string[] = [];
		const noted = (step: (asked: Asked) => AssistantMessage) => async (asked: Asked) => {
			refusals.push(h.results().at(-1)!.text);
			await writePlan(after);
			return step(asked);
		};
		const others = ["Book the venue", "Order the badges (in progress)"];
		h.respond([
			calls("complete", { evidence: "Committed", leave: others }),
			noted(calls("complete", { evidence: "Committed", leave: ["Book a venue"] })),
			noted(calls("complete", { evidence: "Committed", leave: others })),
			says("Done."),
		]);
		const goal = await goalOf({ objective: "Add a license" });
		const view = await goalWhen(goal, "complete", (now) => now.status === "complete");
		assert.match(refusals[0]!, /open steps:\s*- Add the license \(in progress\)/);
		assert.doesNotMatch(refusals[0]!, /venue|badges/);
		assert.match(refusals[1]!, /Book the venue[\s\S]*Order {2}the badges/);
		assert.match(refusals[1]!, /leave them in the plan just as they are/);
		assert.deepEqual(view.leftOpen, ["Book the venue", "Order  the badges"]);
	});

	it("takes the starter plan for no plan", async () => {
		h.respond([calls("complete", { evidence: "Shipped" }), says("Done.")]);
		const goal = await goalOf({ objective: "Ship it" });
		const view = await goalWhen(goal, "complete", (now) => now.status === "complete");
		assert.equal(view.turns, 1);
		assert.doesNotMatch((await turnsPlaced())[0]!.text, /Plan:/);
	});
});

describe("a worker that restarts", () => {
	it("goes on with the turn it was in", async () => {
		const slow = held(says("Lost."));
		h.respond([checkpoint("Step one"), slow.step]);
		const goal = await goalOf({ objective: "Ship it" });
		await slow.asked;
		h.respond([says("One."), calls("complete", { evidence: "Done" }), says("Done.")]);
		await h.restart(context);
		const view = await goalWhen(goal, "complete", (now) => now.status === "complete" && !now.working);
		assert.deepEqual([view.turns, view.strikes], [2, 0]);
		assert.deepEqual(
			(await turnsPlaced()).map(({ turn }) => turn),
			[1, 2],
		);
	});
});
