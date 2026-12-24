// Gives a session's agent the turns of its goal, one after another. It keeps no plan of its own: at every change (a
// commit in the session, the goal, what the agent holds) it looks at the goal as the server has it and at the session,
// and does the one thing that comes next. So a worker that starts again in the middle of a turn finds the turn and goes
// on with it: turns are placed by their number (`requestId`), once.
//
// What comes next, in order:
//   a turn is under way and settled        -> tell the server how it ended
//   ... and the goal was stopped, removed, or used up a limit -> cut the turn off
//   someone stopped the agent, whatever it was at work on    -> pause the goal
//   no turn, the goal is active, the session is quiet         -> start the next
//   the session used tokens, or the time is up                -> tell the server, which decides on the limits
import { setTimeout as delay } from "node:timers/promises";
import {
	awaitWithContext,
	type Context,
	type Reference,
	reportError,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { ConversationBusy, InboxDoc, type SubmissionId } from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing, Holding, OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { StopsDoc, stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { cutBy, type GoalId, GoalKind, GoalTurn, type GoalView, NOTE_MAX, type TurnOutcome } from "./contract.ts";
import { messages } from "./messages.ts";
import { doneIn, type PlanChecklist } from "./plan-checklist.ts";
import { goalsPlugin } from "./plugin.ts";
import { readSession, type SessionReading } from "./session-tokens.ts";
import { turnInput } from "./turn-text.ts";

/** How long commits are gathered before a look. */
const GATHER_MS = 250;
/** How long a session is quiet before the next turn starts: a person's message sent as one ends goes first. */
const QUIET_MS = 500;
/** The wait after a failed look, doubled up to the longest. */
const RETRY_MS = 1_000;
const RETRY_LONGEST_MS = 60_000;
/** setTimeout's longest delay. */
const TIMER_LONGEST_MS = 2 ** 31 - 1;

/** What the driver reads of its worker, each as it is now. */
export type DriverSources = {
	readonly harness: () => OpenHarness | undefined;
	readonly settings: () => SessionSettings | null | undefined;
	readonly holding: () => Holding | null | undefined;
	readonly plan: PlanChecklist;
	/** Whether a goal wants this worker to stay. */
	readonly busy: (busy: boolean) => void;
};

/** A goal of the session, as the agents hold it with Take turns. */
type DrivenGoal = {
	readonly thing: GoalId;
	readonly view: GoalView;
	readonly ref: NonNullable<ReturnType<typeof driven>>;
};

/** The turn this worker placed or found. */
type Turn = {
	readonly goal: GoalId;
	readonly number: number;
	readonly conversation: ConversationKey;
	readonly submission: SubmissionId;
	cut: boolean;
};

/** The goals the agents hold. */
export function heldGoals(holding: Holding | null | undefined): readonly HeldThing<typeof GoalKind>[] {
	// Cast: the holding lists a kind's things under the kind's name, each held by that kind's contract.
	return (holding?.things.get(GoalKind.name) ?? []) as unknown as readonly HeldThing<typeof GoalKind>[];
}

function driven(ref: Reference<typeof GoalKind.contract>) {
	return withTicks(ref, "read", "drive");
}

export class GoalDriver {
	readonly #from: DriverSources;
	#wake = Promise.withResolvers<"now" | "gather">();
	#turn: Turn | undefined;
	/** The token count the server was last told, for which goal. */
	#told: { readonly goal: GoalId; readonly tokens: number } | undefined;

	/** How often a conversation had been stopped when this last looked, while a goal is under way. */
	#stops: { readonly conversation: ConversationKey; readonly count: number } | undefined;

	constructor(from: DriverSources) {
		this.#from = from;
	}

	/** Something it goes by changed: it looks again, for a `commit` a moment later. */
	changed(by: "commit" | "other"): void {
		this.#wake.resolve(by === "commit" ? "gather" : "now");
	}

	/** Drives until `context` ends. */
	async run(context: Context): Promise<void> {
		let failures = 0;
		let next: number | undefined = 0;
		for (;;) {
			if ((await this.#woken(next, context)) === "gather") {
				await delay(GATHER_MS, undefined, { signal: context.abortSignal });
			}
			this.#wake = Promise.withResolvers();
			try {
				next = await this.#look(context);
				failures = 0;
			} catch (error) {
				if (context.abortSignal?.aborted) throw error;
				if (this.#from.harness()?.closing === true) continue;
				if (failures === 0) reportError("goals: a goal's turns", error, context);
				next = Math.min(RETRY_LONGEST_MS, RETRY_MS * 2 ** failures++);
			}
		}
	}

	/** Waits for a change, or `ms` at most (`undefined`: for as long as it takes). */
	async #woken(ms: number | undefined, context: Context): Promise<"now" | "gather" | "time"> {
		if (ms === undefined) return awaitWithContext(this.#wake.promise, context);
		const timer = withCancel(context);
		try {
			return await Promise.race([
				this.#wake.promise,
				delay<"time">(Math.min(TIMER_LONGEST_MS, ms), "time", { signal: timer.context.abortSignal }),
			]);
		} finally {
			timer.cancel();
		}
	}

	/** Does what comes next; answers when to look again if nothing changes before. */
	async #look(context: Context): Promise<number | undefined> {
		const open = this.#from.harness();
		const settings = this.#from.settings();
		const holding = this.#from.holding();
		// While these load, or are gone for a moment (a reload), nothing is known: neither a goal nor that there is none.
		if (open === undefined || open.closing || !settings?.known || settings.ended || !holding) return undefined;
		const goals = this.#goals(holding);
		if (this.#turn !== undefined && !goals.some(({ thing }) => thing === this.#turn?.goal)) {
			const removed = this.#turn;
			this.#turn = undefined;
			await this.#cut(open, removed, context);
		}
		const goal = goals.find(({ view }) => view.working) ?? goals.find(({ view }) => view.status === "active");
		this.#from.busy(goal !== undefined);
		if (goal === undefined) {
			// Whoever stops the agent now stops no goal: one resumed later counts from there.
			this.#stops = undefined;
			return undefined;
		}
		await this.#from.plan.loaded(context);

		const conversation = goal.view.working ? (goal.view.conversation as ConversationKey) : settings.main;
		if (await this.#interrupted(open, goal, conversation, context)) return undefined;
		const read = () => readSession(open.durable, conversationId(conversation), context);
		const reading = await read();
		if (goal.view.working) return this.#follow(open, goal, conversation, reading, context);

		const view = await this.#meter(goal, reading, context);
		if (view.status !== "active" || !reading.quiet) return leftOf(view);
		await delay(QUIET_MS, undefined, { signal: context.abortSignal });
		const later = await read();
		// A Stop makes the session quiet, so it is looked for after that.
		if (!later.quiet || (await this.#interrupted(open, goal, conversation, context))) return leftOf(view);
		return this.#begin(open, goal, conversation, later, context);
	}

	/** Pauses `goal` when `conversation` was stopped since the last look; answers whether it did. */
	async #interrupted(
		open: OpenHarness,
		goal: DrivenGoal,
		conversation: ConversationKey,
		context: Context,
	): Promise<boolean> {
		const last = this.#stops;
		const count = await stopsOf(open, conversation, context);
		const stopped = last?.conversation === conversation && count > last.count && goal.view.status === "active";
		if (stopped) {
			// Its next turn may wait behind what was stopped. One that ran is settled by the Stop itself.
			const turn = goal.view.working ? await this.#turnOf(open, goal, conversation, context) : undefined;
			if (turn) await open.durable.abortSubmission(turn.submission, context, conversationId(conversation));
			await goal.ref.interrupt({}, context);
		}
		this.#stops = { conversation, count };
		return stopped;
	}

	/** The session's own goals (made in it, not come down from above), oldest first. */
	#goals(holding: Holding): DrivenGoal[] {
		const goals: DrivenGoal[] = [];
		for (const { thing, depth, ref } of heldGoals(holding)) {
			const goal = driven(ref);
			if (depth === 0 && goal !== undefined) goals.push({ thing, view: goal.goal.value, ref: goal });
		}
		return goals.sort((a, b) => (a.thing < b.thing ? -1 : 1));
	}

	async #begin(
		open: OpenHarness,
		goal: DrivenGoal,
		conversation: ConversationKey,
		{ tokens }: SessionReading,
		context: Context,
	): Promise<number | undefined> {
		const { steps } = this.#from.plan;
		const view = await goal.ref.beginTurn(
			// A plan that can't be read now may come back in the turn: its steps are no progress of the turn then.
			{ conversation, tokens, planDone: steps === undefined ? Number.MAX_SAFE_INTEGER : doneIn(steps) },
			context,
		);
		this.#told = { goal: goal.thing, tokens };
		if (!view.working) return undefined;
		await this.#place(open, goal.thing, view, conversation, context);
		return leftOf(view);
	}

	/** Places the turn `view` is in, as an input of the conversation; the same turn placed again is the same input. */
	async #place(
		open: OpenHarness,
		goal: GoalId,
		view: GoalView,
		conversation: ConversationKey,
		context: Context,
	): Promise<Turn> {
		const submission = await open.submit(
			conversation,
			{
				text: turnInput(view, this.#from.plan.steps),
				requestId: requestOf(goal, view.turns),
				author: {
					kind: "plugin",
					plugin: goalsPlugin.name,
					name: messages.in(undefined).render(messages.message("sender")),
				},
				whenBusy: "followUp",
				entry: { kind: GoalTurn.kind, data: { turn: view.turns, of: view.limits.turns ?? 0 } },
			},
			context,
		);
		const turn: Turn = { goal, number: view.turns, conversation, submission, cut: false };
		this.#turn = turn;
		return turn;
	}

	/** Goes on with the turn goal `goal` is in: found again, ended, cut off or left to work. */
	async #follow(
		open: OpenHarness,
		goal: DrivenGoal,
		conversation: ConversationKey,
		reading: SessionReading,
		context: Context,
	): Promise<number | undefined> {
		const { view, thing } = goal;
		const turn = await this.#turnOf(open, goal, conversation, context);
		const record = turn && (await (await open.durable.submission(turn.submission, context))?.status(context));
		if (turn === undefined || record === undefined || record.status === "done" || record.status === "unanswered") {
			const { steps } = this.#from.plan;
			await goal.ref.endTurn(
				{
					turn: view.turns,
					...endOf(record),
					tokens: reading.tokens,
					planDone: steps === undefined ? 0 : doneIn(steps),
				},
				context,
			);
			this.#told = { goal: thing, tokens: reading.tokens };
			this.#turn = undefined;
			// The goal's new state comes with the server's next word, which wakes this again.
			return undefined;
		}
		const now = await this.#meter(goal, reading, context);
		// Also of a goal that is paused, blocked or complete: its last turn is held to the limits like any other.
		const over = now.status === "stopped" || now.status === "budget_limited" || cutBy(now, Date.now()) !== undefined;
		if (over) {
			if (!turn.cut) await this.#cut(open, turn, context);
			// Its end is a commit, which wakes this again.
			return undefined;
		}
		return leftOf(now);
	}

	/** The turn `goal` is in; `undefined`: it was never placed, and the goal no longer wants it. */
	async #turnOf(
		open: OpenHarness,
		{ thing, view }: DrivenGoal,
		conversation: ConversationKey,
		context: Context,
	): Promise<Turn | undefined> {
		if (this.#turn?.goal === thing && this.#turn.number === view.turns) return this.#turn;
		const found = await open.durable.commit(
			(tx) => tx.submissionByRequest(conversationId(conversation), requestOf(thing, view.turns)),
			context,
		);
		if (found !== undefined) {
			this.#turn = { goal: thing, number: view.turns, conversation, submission: found.id, cut: false };
			return this.#turn;
		}
		return view.status === "active" ? this.#place(open, thing, view, conversation, context) : undefined;
	}

	/** Ends `turn` now: taken back while it still waits, else stopped as a person's Stop would. */
	async #cut(open: OpenHarness, turn: Turn, context: Context): Promise<void> {
		turn.cut = true;
		const how = await open.durable.abortSubmission(turn.submission, context, conversationId(turn.conversation));
		if (how !== "already_placed") return;
		await stopConversation(open, turn.conversation, context);
		// Its own stop pauses nothing.
		if (this.#stops?.conversation === turn.conversation) {
			this.#stops = { ...this.#stops, count: await stopsOf(open, turn.conversation, context) };
		}
		await goOn(open, turn.conversation, context);
	}

	/** Tells the server the session's count when it changed or the time is up; answers the goal as it is then. */
	async #meter({ thing, view, ref }: DrivenGoal, { tokens }: SessionReading, context: Context): Promise<GoalView> {
		if (view.status !== "active" && !view.working) return view;
		const told = this.#told?.goal === thing && this.#told.tokens === tokens;
		if (told && (leftOf(view) ?? 1) > 0) return view;
		const now = await ref.meter({ tokens }, context);
		this.#told = { goal: thing, tokens };
		return now;
	}
}

/**
 * Starts on what waits in `conversation` behind a turn that was cut off, if anything does: a scheduled prompt, a message
 * from a chat app. A stop leaves those queued until the next input, which may never come where nobody is looking.
 */
async function goOn(open: OpenHarness, conversation: ConversationKey, context: Context): Promise<void> {
	const id = conversationId(conversation);
	const inbox = await open.durable.snapshot(InboxDoc, id, context);
	if (!inbox?.items.some(({ mode }) => mode !== "write")) return;
	try {
		await (await open.durable.conversation(id, context))?.submit({ type: "continue" }, context);
	} catch (error) {
		// Another input came first, and took them along.
		if (!(error instanceof ConversationBusy)) throw error;
	}
}

/** How often `conversation` was stopped so far, by whoever did. */
async function stopsOf(open: OpenHarness, conversation: ConversationKey, context: Context): Promise<number> {
	return (await open.durable.snapshot(StopsDoc, conversationId(conversation), context))?.count ?? 0;
}

const requestOf = (goal: GoalId, turn: number) => `goals:${goal}:${turn}`;

/** The milliseconds until `view`'s time is up; `undefined` without a time limit under way. */
function leftOf({ limits, activeMs, activeSince }: GoalView): number | undefined {
	if (limits.minutes === null || activeSince === null) return undefined;
	return Math.max(0, activeSince + limits.minutes * 60_000 - activeMs - Date.now());
}

/** How a turn ended, from its input's record (`undefined`: it never ran). */
function endOf(record: { readonly status: string; readonly reason?: string; readonly detail?: unknown } | undefined): {
	readonly outcome: TurnOutcome;
	readonly note?: string;
} {
	if (record === undefined || record.reason === "aborted") return { outcome: "interrupted" };
	if (record.status === "done") return { outcome: "done" };
	const detail = typeof record.detail === "string" && record.detail !== "" ? `: ${record.detail}` : "";
	return { outcome: "failed", note: `The turn failed (${record.reason})${detail}`.slice(0, NOTE_MAX) };
}
