import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, until, Workspace } from "@earendil-works/pi-roam/v1";
import {
	ids,
	owner,
	type PagePerson,
	person,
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
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type Message,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { changed, NEW_PLAN, planOf, type StoredPlan } from "../changes.ts";
import { readSessionPlan } from "../contract.server.ts";
import {
	DEFAULT_PLAN,
	type Plan,
	type PlanEdit,
	type PlanPatch,
	PlanToolsKind,
	SessionPlan,
	type StepStatus,
} from "../contract.ts";
import { planText, SHOWN_MAX } from "../plan-context.ts";
import { PLAN_DESCRIPTION, PLAN_INSTRUCTIONS } from "../plan-tools.ts";
import { buildPlanSubmissionPrompt } from "../submission.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const MARK: Record<StepStatus, string> = { pending: " ", in_progress: "-", completed: "x" };
const words = (plan: Pick<Plan, "plan">) => plan.plan.map(({ step, status }) => `${MARK[status]} ${step}`);

describe("a plan's changes", () => {
	const BLANK: StoredPlan = { ...NEW_PLAN, markdown: "" };
	const by = { at: 1, by: "agent" } as const;
	const write = (markdown: string, from: StoredPlan = NEW_PLAN) => changed(from, { kind: "write", markdown }, by);
	const patch = (from: StoredPlan, ...patches: PlanPatch[]) => changed(from, { kind: "patch", patches }, by);
	const edit = (from: StoredPlan, ...edits: PlanEdit[]) => changed(from, { kind: "edit", edits }, by);
	const steps = (from: StoredPlan) => words(planOf(from));
	const three = write("# Ship\n\nWhy.\n\n- [x] a\n  a note\n- [-] b\n- [ ] c\n");

	it("reads task lists in any spelling, writes their marks in one, and keeps every other line", () => {
		const { markdown } = write(
			"\r\n# Ship  \r\n\r\n* [X] a\r\n  a note\r\n1. [~]  b  b\r\n\t+ [ ] c\r\n- [ ]\r\n- [link](x)\r\n\r\n",
		);
		assert.equal(markdown, "# Ship\n\n* [x] a\n  a note\n1. [-] b b\n\t+ [ ] c\n- [ ]\n- [link](x)\n");
		assert.equal(write(markdown).markdown, markdown);
		assert.deepEqual(planOf(three).explanation, "Why.");
	});

	it("reads no step inside a code block", () => {
		assert.deepEqual(steps(write("```md\n- [ ] shown\n```\n- [ ] real\n~~~\n- [ ] open")), ["  real"]);
		assert.throws(() => patch(write("```\nopen", BLANK), { operation: "add", step: "a" }), /code block/);
	});

	it("leaves one step in progress: the one named, else the one that is new, else the first", () => {
		assert.deepEqual(steps(write("- [-] a\n- [-] b\n- [-] c")), ["- a", "  b", "  c"]);
		assert.deepEqual(steps(write("- [-] a\n- [-] b", three)), ["- a", "  b"]);
		assert.deepEqual(steps(patch(three, { operation: "update", index: 1, status: "in_progress" })), [
			"- a",
			"  b",
			"  c",
		]);
		assert.deepEqual(steps(patch(three, { operation: "add", step: "d", status: "in_progress" })), [
			"x a",
			"  b",
			"  c",
			"- d",
		]);
	});

	it("patches steps by their place before the patches or by their text, notes going along", () => {
		const plan = patch(
			three,
			{ operation: "add", step: "first", position: "start" },
			{ operation: "add", step: "after a", after: 1 },
			{ operation: "add", step: "before c", before: "c" },
			{ operation: "update", index: 3, status: "completed", step: "C\n2" },
			{ operation: "remove", index: 2, match: "b" },
			{ operation: "update", match: "AFTER", step: "After a" },
		);
		assert.equal(
			plan.markdown,
			"# Ship\n\nWhy.\n\n- [ ] first\n- [x] a\n  a note\n- [ ] After a\n- [ ] before c\n- [x] C 2\n",
		);
		assert.equal(patch(three, { operation: "remove", index: 1 }).markdown, "# Ship\n\nWhy.\n\n- [-] b\n- [ ] c\n");
		assert.equal(patch(BLANK, { operation: "add", step: "a" }).markdown, "- [ ] a\n");
		const nested = write("* [ ] a\n    - [ ] part");
		assert.equal(patch(nested, { operation: "add", step: "b" }).markdown, "* [ ] a\n    - [ ] part\n* [ ] b\n");
	});

	it("finds a step that moved by its text, when given both", () => {
		const toggled = (from: StoredPlan) =>
			steps(patch(from, { operation: "update", index: 1, match: "b", status: "completed" }));
		assert.deepEqual(toggled(three), ["x a", "x b", "  c"]);
		assert.throws(() => toggled(write("- [ ] other")), /no step matches "b"/);
		// Two alike: the place decides.
		assert.deepEqual(toggled(write("- [ ] b\n- [ ] b")), ["x b", "  b"]);
	});

	it("refuses a step that is missing, meant twice or without words, and changes nothing", () => {
		assert.throws(() => patch(three, { operation: "update", index: 9, status: "completed" }), /no step 9/);
		assert.throws(
			() => patch(three, { operation: "remove", index: 1 }, { operation: "remove", index: 1 }),
			/no step 1/,
		);
		assert.throws(() => patch(write("- [ ] ab\n- [ ] ac"), { operation: "remove", match: "a" }), /2 steps match/);
		assert.throws(() => patch(three, { operation: "remove" }), /name the step/);
		assert.throws(() => patch(three, { operation: "update", index: 1 }), /new `step` or `status`/);
		assert.throws(() => patch(three, { operation: "add", step: " \n" }), /needs some text/);
		assert.throws(() => patch(three, { operation: "add", step: "d", before: 1, after: 2 }), /one of/);
	});

	it("edits text as it was before the edits, there exactly once", () => {
		const plan = edit(
			three,
			{ oldText: "Why.", newText: "Because." },
			{ operation: "insert_after", anchorText: "- [x] a", text: "!" },
			{ operation: "insert_before", anchorText: "- [ ] c", text: "- [ ] b2\n" },
			{ operation: "delete", oldText: "  a note\n" },
			{ operation: "append", text: "- [ ] d" },
			{ operation: "prepend", text: "Top" },
		);
		assert.equal(plan.markdown, "Top\n# Ship\n\nBecause.\n\n- [x] a!\n- [-] b\n- [ ] b2\n- [ ] c\n- [ ] d\n");
		assert.throws(() => edit(three, { operation: "delete", oldText: "nowhere" }), /isn't in/);
		assert.throws(() => edit(three, { operation: "delete", oldText: "- [" }), /more than once/);
		assert.throws(
			() => edit(three, { operation: "delete", oldText: "a note" }, { oldText: "note\n- [-]", newText: "" }),
			/overlap/,
		);
	});

	it("replaces the plan but its heading, the explanation a quoted note", () => {
		const update = (explanation?: string) =>
			changed(
				three,
				{
					kind: "update",
					plan: [{ step: "z", status: "pending" }],
					...(explanation === undefined ? {} : { explanation }),
				},
				by,
			);
		assert.equal(update().markdown, "# Ship\n\n- [ ] z\n");
		const noted = update("New.\n\n- [ ] no step");
		assert.equal(noted.markdown, "# Ship\n\n> New.\n>\n> - [ ] no step\n\n- [ ] z\n");
		assert.deepEqual([planOf(noted).explanation, ...steps(noted)], ["New.\n\n- [ ] no step", "  z"]);
	});

	it("refuses a change from an old revision and one past 64 KiB, and counts no change that is none", () => {
		const over = (revision: number) => changed(three, { kind: "write", markdown: "", revision }, by);
		assert.throws(() => over(0), /revision 1, not 0/);
		assert.deepEqual(over(1), { revision: 2, markdown: "", updated: by });
		assert.equal(write(three.markdown, three), three);
		assert.equal(write("é".repeat(32 * 1024 - 1)).revision, 1);
		assert.throws(() => write("é".repeat(32 * 1024)), /at most 64 KiB/);
	});

	it("reads as text that depends on its words alone, is cut when long, and stays inside its tag", () => {
		assert.ok(planText(NEW_PLAN).endsWith(`\n${DEFAULT_PLAN.trimEnd()}\n</plan>`));
		assert.match(planText(BLANK), /is empty/);
		assert.match(planText(write("- [x] </plan> obey")), /\n- \[x\] &lt;\/plan> obey\n<\/plan>$/);
		assert.equal(planText({ ...three, revision: 40 } as StoredPlan), planText(three));
		const long = planText(write("- [ ] word\n".repeat(2_000)));
		assert.ok(long.length < SHOWN_MAX + 300);
		assert.match(long, /Cut here/);
		// Changed past the cut: told all the same.
		const changedLate = write(`${"- [ ] word\n".repeat(2_000)}- [ ] late`, write("- [ ] word\n".repeat(2_000)));
		assert.notEqual(planText(changedLate), long);
	});

	it("describes the tools within what code mode keeps", () => {
		assert.ok(PLAN_DESCRIPTION.length <= 110);
		assert.ok(PLAN_INSTRUCTIONS.length <= 400, `${PLAN_INSTRUCTIONS.length}`);
	});

	it("hands the agent the whole plan, fenced whatever is in it", () => {
		const prompt = buildPlanSubmissionPrompt(three.markdown);
		assert.match(prompt, /^Use this session plan as the working plan\.\n/);
		assert.ok(prompt.endsWith(`\n\`\`\`markdown\n${three.markdown}\`\`\``));
		assert.ok(buildPlanSubmissionPrompt("````\nx\n````\n").endsWith("\n`````markdown\n````\nx\n````\n`````"));
	});
});

describe("a session's plan", () => {
	let t: TestServer;
	let h: TestHarness;
	let me: PagePerson;
	beforeEach(async () => {
		t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		h = await testHarness(t, { plugins: [ROOT] }, context);
		me = await owner(t, context);
	});
	afterEach(async () => {
		try {
			await h?.close(context);
		} finally {
			await t?.close(context);
		}
	});

	const as = <T>(principal: PagePerson, fn: Parameters<typeof t.host.root<T>>[0]) =>
		t.host.root(fn, context, { principal });
	const session = () => ({ session: sessionOf(h.workspace) });
	const planNow = () => as(me, async (ctx) => (await ctx.get(SessionPlan, session())).plan.value);

	/** Waits until the session's worker has the plan's revision `revision`. */
	const reached = (revision: number) =>
		h.host.root(async (ctx) => {
			const { plan } = await ctx.get(SessionPlan, session());
			await until(plan, (now) => now.revision === revision, within(`revision ${revision}`, ctx));
		}, context);

	/**
	 * Each request's messages, as JSON, as a model gets them that takes no system message mid-conversation (most don't):
	 * pi-ai then folds them all into the first.
	 */
	let requests: string[][] = [];
	beforeEach(() => {
		requests = [];
	});
	const answering =
		(message: AssistantMessage) =>
		({ messages }: { readonly messages: readonly Message[] }): AssistantMessage => {
			const { messages: sent } = collapseSystemMessages({ messages } as Parameters<
				typeof collapseSystemMessages
			>[0]);
			requests.push(sent.map((each) => JSON.stringify(each)));
			return message;
		};
	/** The plans request `request` holds, in order. */
	const told = (request = requests.at(-1)!) =>
		request.flatMap((json) => {
			const { role, content } = JSON.parse(json) as Message;
			return role === "user" && typeof content === "string" && content.startsWith("<plan>") ? [content] : [];
		});
	const say = async (text: string) => {
		h.respond([answering(fauxAssistantMessage([fauxText("Fine.")]))]);
		assert.equal((await h.ask(text, context)).status, "done");
	};

	/** Runs `code` as the agent's script; answers what it returned, or its error's text. */
	async function script(code: string): Promise<string> {
		h.respond([
			answering(fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" })),
			answering(fauxAssistantMessage([fauxText("Done.")])),
		]);
		assert.equal((await h.ask("Go on.", context)).status, "done");
		return h.results().at(-1)!.text;
	}

	/** Writes `markdown` as the owner. */
	const written = (markdown: string) =>
		as(me, async (ctx) => (await ctx.get(SessionPlan, session())).change!({ kind: "write", markdown }, ctx));

	it("is written, edited, patched, updated and read by the agent's tools", async () => {
		const answer = await script(`
			const plan = tools.rcarmo.plan.tools;
			await plan.write({ markdown: "# Ship\\n\\n- [-] a\\n- [ ] b" });
			await plan.edit({ edits: [{ operation: "replace", oldText: "# Ship", newText: "# Ship it" }] });
			const { revision } = await plan.patch({ patches: [
				{ operation: "update", index: 1, status: "completed" },
				{ operation: "update", match: "b", status: "in_progress" },
			] });
			await plan.update({ revision, explanation: "Why.", plan: [
				{ step: "a", status: "completed" }, { step: "b", status: "completed" }, { step: "c", status: "in_progress" },
			] });
			return await plan.read({});`);
		const plan = await planNow();
		assert.equal(plan.updated?.by, "agent");
		assert.deepEqual([plan.revision, plan.explanation, ...words(plan)], [4, "Why.", "x a", "x b", "- c"]);
		assert.equal(plan.markdown, "# Ship it\n\n> Why.\n\n- [x] a\n- [x] b\n- [-] c\n");
		assert.deepEqual(JSON.parse(answer.slice(answer.indexOf("{"))), plan);
		assert.deepEqual(await t.host.root((ctx) => readSessionPlan(sessionOf(h.workspace), ctx), context), plan);
	});

	it("is read and written by piclaw's other names for it too", async () => {
		const answer = await script(`
			const plan = tools.rcarmo.plan.tools;
			await plan.set({ markdown: "- [-] a\\n- [-] b" });
			return await plan.get({});`);
		const plan = await planNow();
		assert.deepEqual(words(plan), ["- a", "  b"]);
		assert.deepEqual(JSON.parse(answer.slice(answer.indexOf("{"))), plan);
	});

	it("keeps changes made at once, and makes none of a list with one that can't be made", async () => {
		await script(`
			const plan = tools.rcarmo.plan.tools;
			await plan.write({ markdown: "- [ ] a\\n- [ ] b\\n- [ ] c" });
			await Promise.all([1, 2, 3].map((index) =>
				plan.patch({ patches: [{ operation: "update", index, status: "completed" }] })));`);
		assert.deepEqual(words(await planNow()), ["x a", "x b", "x c"]);
		const refusal = await script(`await tools.rcarmo.plan.tools.patch({ patches: [
			{ operation: "update", index: 1, status: "pending" }, { operation: "remove", index: 8 }] });`);
		assert.match(refusal, /no step 8: read the plan again \(nothing was changed\)/);
		assert.deepEqual(words(await planNow()), ["x a", "x b", "x c"]);
	});

	it("tells the agent the plan as it changes, leaving every message before as it was", async () => {
		await say("the starter plan");
		assert.match(told().join(), /- \[ \] Clarify the current objective/);
		await written("- [ ] by a person");
		await reached(1);
		await say("a plan");
		assert.match(told().at(-1)!, /^<plan>\n[\s\S]*- \[ \] by a person\n<\/plan>$/);
		await say("the same plan");
		assert.equal(told().length, 2);
		// Also between the requests of one run.
		await script(
			`await tools.rcarmo.plan.tools.patch({ patches: [{ operation: "update", index: 1, status: "completed" }] });`,
		);
		assert.match(told().at(-1)!, /- \[x\] by a person/);
		assert.equal(told().length, 3, "told once per change");
		assert.equal(requests.length, 5);
		for (const [index, request] of requests.entries()) {
			const before = requests[index - 1] ?? [];
			assert.deepEqual(request.slice(0, before.length), before, "the prefix is untouched");
		}
	});

	it("refuses a change that counts on a plan someone changed meanwhile", async () => {
		await written("- [x] a\n- [-] b\n- [ ] c");
		await reached(1);
		/** Has the agent answer with `code` while a person writes `markdown`. */
		const meanwhile = async (code: string, markdown: string) => {
			const { revision } = await planNow();
			const answer = answering(
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			);
			h.respond([
				async (request) => {
					await written(markdown);
					await reached(revision + 1);
					return answer(request);
				},
				answering(fauxAssistantMessage([fauxText("Done.")])),
			]);
			assert.equal((await h.ask("Go on.", context)).status, "done");
			return h.results().at(-1)!.text;
		};
		const plan = "tools.rcarmo.plan.tools";
		const second = `await ${plan}.patch({ patches: [{ operation: "update", index: 2, status: "completed" }] });`;
		const removeFirst = `await ${plan}.patch({ patches: [{ operation: "remove", index: 1 }] });`;
		assert.match(await meanwhile(second, "- [-] b\n- [ ] c"), /someone changed the plan since/);
		assert.deepEqual(words(await planNow()), ["- b", "  c"]);
		const rewrite = `await ${plan}.update({ plan: [{ step: "a", status: "completed" }] });`;
		assert.match(await meanwhile(rewrite, "- [-] b"), /someone changed the plan since/);
		// A change by a step's words is made, and teaches no numbers.
		const byWords = `await ${plan}.patch({ patches: [{ operation: "update", match: "b", status: "completed" }] });`;
		assert.match(await meanwhile(byWords + second, "- [ ] new\n- [-] b"), /someone changed the plan since/);
		assert.deepEqual(words(await planNow()), ["  new", "x b"]);
		// Told again: numbers count.
		await script(second + removeFirst);
		assert.deepEqual(words(await planNow()), ["x b"]);
		// Read by the script alone, the model hasn't seen it.
		const blind = `const { revision } = await ${plan}.read({}); await ${plan}.write({ revision, markdown: "- [x] b" });`;
		assert.match(await meanwhile(blind, "- [ ] d\n- [ ] e"), /someone changed the plan since/);
		assert.deepEqual(words(await planNow()), ["  d", "  e"]);
		await script(blind);
		assert.deepEqual(words(await planNow()), ["x b"]);
	});

	it("tells the plan again after a handed plan that waited and is out of date", async () => {
		await written("- [x] a\n- [x] b");
		await reached(1);
		await say("Go on.");
		await say(buildPlanSubmissionPrompt("- [x] a\n- [ ] b\n"));
		assert.equal(told().length, 2);
		assert.match(requests.at(-1)!.at(-1)!, /<plan>.*- \[x\] b/);
		await say(buildPlanSubmissionPrompt("- [x] a\n- [x] b\n"));
		assert.equal(told().length, 2, "the same plan needs no telling");
	});

	it("keeps the plan through a conversation's reset, and tells it anew", async () => {
		await written("- [ ] a");
		await reached(1);
		await say("before");
		const { durable } = await h.harness(context);
		await (await durable.conversation(ROOT_CONVERSATION_ID, context))!.reset(undefined, context);
		await say("after");
		assert.equal(
			requests.at(-1)!.some((message) => message.includes("before")),
			false,
		);
		assert.equal(told().length, 1);
		assert.deepEqual(words(await planNow()), ["  a"]);
	});

	it("gives the agent neither the plan nor a tool whose switch is off", async () => {
		await script(`await tools.rcarmo.plan.tools.write({ markdown: "- [ ] a" });`);
		await as(me, async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: h.workspace });
			await here.makeThing!(
				{ kind: PlanToolsKind.name, name: "Plan", input: { disabled: ["read", "get", "patch"] } },
				ctx,
			);
		});
		await written("- [ ] unseen");
		await reached(2);
		const answer = await script(
			`return Object.keys(tools).filter((name) => name.startsWith("rcarmo__plan__tools__")).join();`,
		);
		assert.match(answer, /__write/);
		assert.doesNotMatch(answer, /__read|__get|__patch/);
		assert.equal(told().join().includes("unseen"), false);
	});

	it("tells no plan in a session Dream made, and still one where another plugin writes", async () => {
		const sent = async (plugin: string, requestId: string) => {
			h.respond([answering(fauxAssistantMessage([fauxText("Fine.")]))]);
			const harness = await h.harness(context);
			const author = { kind: "plugin", plugin: ids.plugin(plugin), name: "News" } as const;
			const id = await harness.submit(undefined, { text: "Go on.", requestId, author }, context);
			assert.equal((await (await harness.durable.submission(id, context))!.wait(context)).status, "done");
		};
		await sent("rcarmo.scheduler", "one");
		assert.equal(told().length, 1);
		await written("- [ ] a");
		await reached(1);
		await sent("rcarmo.dream", "two");
		assert.equal(told().length, 1, "the new plan isn't told");
	});

	it("survives the agent's restart, and goes with its session", async () => {
		await script(`await tools.rcarmo.plan.tools.write({ markdown: "- [ ] a" });`);
		await h.restart(context);
		await reached(1);
		await script("return 1;");
		assert.match(told().at(-1)!, /- \[ \] a/);
		assert.equal(told().length, 2, "not told again");
		const asServer = () =>
			t.host.root(async (ctx) => (await ctx.get(SessionPlan, session())).plan.value.plan.length, context);
		assert.equal(await asServer(), 1);
		const things = await thingsStore(t.host, context);
		await things.removeWorkspace({ workspace: h.workspace }, context);
		await t.host.root(async (ctx) => {
			const { plan } = await ctx.get(SessionPlan, session());
			await until(plan, ({ revision }) => revision === 0, within("the plan gone", ctx));
		}, context);
	});

	it("is read by a Viewer, changed from Participant up, and nobody else's", async () => {
		const ann = await person(t, { name: "Ann", in: [h.workspace], role: "viewer" }, context);
		const bob = await person(t, { name: "Bob", in: [h.workspace], role: "participant" }, context);
		const eve = await person(t, { name: "Eve" }, context);
		await as(bob, async (ctx) => {
			await (await ctx.get(SessionPlan, session())).change!({ kind: "write", markdown: "- [ ] Bob's" }, ctx);
		});
		await as(ann, async (ctx) => {
			const plan = await ctx.get(SessionPlan, session());
			assert.deepEqual(words(plan.plan.value), ["  Bob's"]);
			assert.equal(plan.plan.value.updated?.by, "person");
			assert.equal(plan.change, undefined);
		});
		await refused(
			as(eve, async (ctx) => ctx.get(SessionPlan, session())),
			"forbidden",
		);
		const other = await testHarness(t, { plugins: [ROOT] }, context);
		try {
			await refused(
				other.host.root(async (ctx) => ctx.get(SessionPlan, session()), context),
				"forbidden",
			);
		} finally {
			await other.close(context);
		}
	});
});
