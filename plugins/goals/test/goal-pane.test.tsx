// The Goal pane, card and composer chip on page stand-ins: each state's words and controls, what a person may press,
// and what a refused press says.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	epochNow,
	invalid,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandInValue,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { type SessionSide, SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { GoalKind, type GoalView } from "../contract.ts";
import { GoalPane } from "../contract.web.ts";
import { GoalChip, GoalPaneView } from "../goal-pane.tsx";
import { messages } from "../messages.ts";
import goalsWeb from "../web.tsx";

const pi = ids.workspace("pi");
const session = ids.session("s1");
const conversation = ids.conversation("main") as ConversationKey;
const goalId = ids.thing("g1", GoalKind);
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };

const ACTIVE: GoalView = {
	objective: "Make the importer handle empty lines",
	rubric: "Every test passes",
	status: "active",
	reason: "none",
	note: "Fixed the parser.",
	leftOpen: [],
	limits: { tokens: 10_000, turns: 5, minutes: null },
	tokens: 2_500,
	turns: 2,
	activeMs: 65_000,
	activeSince: null,
	strikes: 0,
	working: true,
	conversation: "main",
};

let page: PageStandIns | undefined;
afterEach(async () => {
	const errors = page?.errors;
	await page?.close(context);
	page = undefined;
	assert.deepEqual(errors ?? [], []);
});

type Tick = "read" | "steer";

/** A page of the session, with the goal in it when `goal` is given, held with `ticks`. */
async function opened(
	goal: StandInValue<GoalView> | undefined,
	{ ticks = ["read", "steer"], makes = true }: { ticks?: readonly Tick[]; makes?: boolean } = {},
): Promise<PageStandIns> {
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna" },
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.goals", facet: goalsWeb }],
			kinds: [GoalKind],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				children: [
					{
						workspace: session as string as WorkspaceId,
						kind: ids.kind("pi.sessions.session"),
						name: "Importer",

						makes: makes ? [GoalKind.name] : [],
						things: goal === undefined ? [] : [{ thing: goalId, kind: GoalKind.name, name: "Importer", ticks }],
					},
				],
			},
			serve: [
				standIn(GoalKind, ({ self, answer }) => ({
					goal: () => goal!.watch(self),
					pause: async () => {
						goal!.set({ ...goal!.value, status: "paused", reason: "person" });
						return null;
					},
					resume: async () => {
						throw invalid("args", "goals: refused", { message: messages.message("refusedTokens") });
					},
					stop: async () => {
						goal!.set({ ...goal!.value, status: "stopped", reason: "person", working: false });
						return null;
					},
					edit: async ({ objective = "", rubric = "", turns = null, tokens = null, minutes = null }) => {
						goal!.set({ ...goal!.value, objective, rubric, limits: { turns, tokens, minutes } });
						return null;
					},
					checkpoint: (args, ctx) => answer("checkpoint", args, ctx),
					block: (args, ctx) => answer("block", args, ctx),
					complete: (args, ctx) => answer("complete", args, ctx),
					beginTurn: (args, ctx) => answer("beginTurn", args, ctx),
					interrupt: (args, ctx) => answer("interrupt", args, ctx),
					meter: (args, ctx) => answer("meter", args, ctx),
					endTurn: (args, ctx) => answer("endTurn", args, ctx),
				})),
			],
		},
		context,
	);
	return page;
}

const pane = () => <GoalPaneView conversation={conversation} route={NO_ROUTE} session={session as SessionId} />;
const words = () => document.body.textContent ?? "";
// An element is never compared by `assert.equal`: a failure would print its whole document.
const button = (name: string) =>
	[...document.querySelectorAll("button")].find((found) => found.textContent?.trim() === name);

describe("the pane", () => {
	it("a complete goal names the plan's steps the agent left as other work", async () => {
		const over = { ...ACTIVE, status: "complete", reason: "evidence", working: false } as const;
		const goal = standInValue<GoalView>(over);
		const on = await opened(goal);
		on.render(pane());
		await waitFor(() => assert.match(words(), /Evidence/));
		assert.equal(document.querySelector("[data-goal-left]") === null, true);
		goal.set({ ...over, leftOpen: ["Book the venue", "Order <b>badges</b>"] });
		await waitFor(() => assert.match(words(), /Left open in the plan, as other work/));
		const left = [...document.querySelectorAll("[data-goal-left] li")].map((item) => item.textContent);
		assert.deepEqual(left, ["Book the venue", "Order <b>badges</b>"]);
	});

	it("shows an active goal's use of each limit, live", async () => {
		const goal = standInValue(ACTIVE);
		const on = await opened(goal);
		on.render(pane());
		await waitFor(() => assert.match(words(), /Make the importer handle empty lines/));
		const meters = () =>
			[...document.querySelectorAll('[role="meter"]')].map((meter) => meter.getAttribute("aria-valuetext"));
		assert.deepEqual(meters(), ["2 of 5", "2,500 of 10,000"]);
		assert.match(words(), /Time1:05/);
		assert.match(words(), /Every test passes/);
		assert.match(words(), /Fixed the parser\./);
		assert.ok(button("Pause"));
		assert.ok(button("Resume") === undefined);
		goal.set({ ...ACTIVE, turns: 3, tokens: 9_000, strikes: 1 });
		await waitFor(() => assert.deepEqual(meters(), ["3 of 5", "9,000 of 10,000", "1 of 3"]));
		const tokens = document.querySelectorAll('[role="meter"]')[1];
		assert.equal(tokens?.getAttribute("data-semantic"), "warning", "close to the limit");
	});

	it("moves the clock of an active goal", async () => {
		const on = await opened(standInValue({ ...ACTIVE, activeMs: 0, activeSince: epochNow() }));
		on.render(pane());
		await waitFor(() => assert.match(words(), /Time0:01/), { timeout: 3_000 });
	});

	it("says why a goal waits, for each reason", async () => {
		const goal = standInValue(ACTIVE);
		const on = await opened(goal);
		on.render(pane());
		const cases: readonly [GoalView["status"], GoalView["reason"], RegExp][] = [
			["paused", "person", /Paused by a person\./],
			["paused", "interrupted", /Paused because someone stopped the agent\./],
			["paused", "raised", /The limit was raised\. Resume to go on\./],
			["blocked", "agent", /needs something from a person.*What it needs/],
			["blocked", "no_progress", /Stopped after 3 turns in a row without progress\./],
			["budget_limited", "tokens", /The token limit is used up\. Raise or clear/],
			["budget_limited", "turns", /The turn limit is used up\. Raise or clear/],
			["budget_limited", "minutes", /The time limit is used up\. Raise or clear/],
		];
		for (const [status, reason, says] of cases) {
			goal.set({ ...ACTIVE, status, reason, working: false });
			await waitFor(() => assert.match(words(), says));
			assert.ok(button("Resume"), reason);
			assert.ok(button("Pause") === undefined, reason);
		}
	});

	it("Pause pauses, and says the turn under way is finishing", async () => {
		const on = await opened(standInValue(ACTIVE));
		on.render(pane());
		await waitFor(() => assert.ok(button("Pause")));
		await on.user.click(button("Pause")!);
		await waitFor(() => assert.match(words(), /Paused.*The turn under way is finishing\./));
	});

	it("shows a refused Resume in the reader's words, until the goal stands elsewhere", async () => {
		const goal = standInValue<GoalView>({ ...ACTIVE, status: "budget_limited", reason: "tokens" });
		const on = await opened(goal);
		on.render(pane());
		await waitFor(() => assert.ok(button("Resume")));
		await on.user.click(button("Resume")!);
		await waitFor(() => assert.match(words(), /The token limit is used up: raise or clear it first\./));
		goal.set({ ...goal.value, status: "paused", reason: "raised" });
		await waitFor(() => assert.match(words(), /The limit was raised\./));
		assert.doesNotMatch(words(), /used up/);

		// Also where only its limits change: a blocked goal over its limit stays blocked as that is raised.
		goal.set({ ...goal.value, status: "blocked", reason: "agent" });
		await waitFor(() => assert.match(words(), /needs something from a person/));
		await on.user.click(button("Resume")!);
		await waitFor(() => assert.match(words(), /The token limit is used up: raise or clear it first\./));
		goal.set({ ...goal.value, limits: { ...goal.value.limits, tokens: 90_000 } });
		await waitFor(() => assert.doesNotMatch(words(), /used up/));
	});

	it("Stop asks first, and a stopped goal offers a new one", async () => {
		const on = await opened(standInValue(ACTIVE));
		on.render(pane());
		await waitFor(() => assert.ok(button("Stop")));
		await on.user.click(button("Stop")!);
		await waitFor(() => assert.match(words(), /It can't be resumed\./));
		assert.match(words(), /Active/, "nothing stopped yet");
		await on.user.click(button("Stop for good")!);
		await waitFor(() => assert.match(words(), /Stopped/));
		assert.ok(button("Resume") === undefined);
		assert.ok(button("Edit") === undefined);
		await on.user.click(button("New goal")!);
		await waitFor(() => assert.ok(document.querySelector("[data-goal-form]")));
	});

	it("Edit writes what is typed, and refuses what is no limit", async () => {
		const goal = standInValue(ACTIVE);
		const on = await opened(goal);
		on.render(pane());
		await waitFor(() => assert.ok(button("Edit")));
		await on.user.click(button("Edit")!);
		const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-goal-limit="${name}"]`)!;
		assert.deepEqual([field("turns").value, field("tokens").value, field("minutes").value], ["5", "10000", ""]);
		await on.user.clear(field("tokens"));
		await on.user.type(field("tokens"), "12");
		await waitFor(() => assert.match(words(), /Tokens: a whole number from 1,000 to 1,000,000,000, or empty\./));
		assert.equal(button("Save")?.disabled, true);
		await on.user.clear(field("tokens"));
		await on.user.type(field("minutes"), "30");
		await on.user.type(document.querySelector("[data-goal-objective]")!, " and tabs");
		await on.user.click(button("Save")!);
		await waitFor(() => assert.ok(button("Edit")));
		assert.deepEqual(goal.value.limits, { turns: 5, tokens: null, minutes: 30 });
		assert.equal(goal.value.objective, "Make the importer handle empty lines and tabs");
	});

	it("gives a reader the goal without its controls", async () => {
		const on = await opened(standInValue(ACTIVE), { ticks: ["read"], makes: false });
		on.render(pane());
		await waitFor(() => assert.match(words(), /Make the importer handle empty lines/));
		for (const name of ["Pause", "Stop", "Edit"]) assert.ok(button(name) === undefined, name);
	});

	it("without a goal, offers whoever may make one the form", async () => {
		const on = await opened(undefined);
		on.render(pane());
		await waitFor(() => assert.match(words(), /No goal in this session yet\./));
		await waitFor(() => assert.equal(button("Start goal")?.disabled, true));
		await on.user.type(document.querySelector("[data-goal-objective]")!, "Ship it");
		await on.user.click(button("Start goal")!);
		await waitFor(() => assert.equal(on.log.calls.filter(({ method }) => method === "makeThing").length, 1));
		const [made] = on.log.calls.filter(({ method }) => method === "makeThing");
		assert.deepEqual(made?.args, {
			kind: GoalKind.name,
			name: "Ship it",
			input: { objective: "Ship it", rubric: "", turns: 20, tokens: null, minutes: null },
		});
	});

	it("without a goal, tells a reader who can set one", async () => {
		const on = await opened(undefined, { makes: false });
		on.render(pane());
		await waitFor(() => assert.match(words(), /Only an editor of this session can set one\./));
		assert.ok(document.querySelector("[data-goal-form]") === null);
	});
});

describe("the chip under the composer", () => {
	const chip = () => document.querySelector<HTMLButtonElement>("[data-goal-chip]");
	const composer = (side: SessionSide) => (
		<SessionSideProvider value={side}>
			<GoalChip focus={() => {}} insert={() => {}} where={{ workspace: pi, session: session as SessionId }} />
		</SessionSideProvider>
	);

	it("says how the goal stands, opens the pane, and goes once the goal is finished", async () => {
		const goal = standInValue(ACTIVE);
		const on = await opened(goal);
		const open: unknown[] = [];
		on.render(composer({ area: "a", open: (entry: unknown) => void open.push(entry) }));
		await waitFor(() => assert.equal(chip()?.textContent, "Goal turn 2 of 5"));
		await on.user.click(chip()!);
		assert.deepEqual(open, [GoalPane]);
		goal.set({ ...ACTIVE, status: "blocked", reason: "agent" });
		await waitFor(() => assert.equal(chip()?.textContent, "Goal: blocked"));
		goal.set({ ...ACTIVE, status: "complete", reason: "evidence" });
		await waitFor(() => assert.ok(chip() === null));
	});
});
