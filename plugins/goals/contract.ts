// The goal kind (`rcarmo.goals.goal`): an objective a session's agent keeps working towards, with its limits, what it
// has used of them and why it last stopped. People steer it; the session's agents report on it; the session's worker
// drives it. Data only: every facet imports it.
import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";

/** How many turns in a row without progress stop a goal. */
export const MAX_STRIKES = 3;
/** The turn limit of a goal made without naming one: a goal always starts bounded. */
export const DEFAULT_TURNS = 20;

export const OBJECTIVE_MAX = 4_000;
export const NOTE_MAX = 2_000;
/** The longest plan step a completion names as left open, and how many. */
export const STEP_MAX = 2_000;
export const LEFT_MAX = 100;

/** What each limit may be. */
export const LIMIT_RANGES = {
	tokens: { min: 1_000, max: 1_000_000_000 },
	turns: { min: 1, max: 1_000 },
	minutes: { min: 1, max: 43_200 },
} as const;

const Tokens = int(LIMIT_RANGES.tokens);
const Turns = int(LIMIT_RANGES.turns);
const Minutes = int(LIMIT_RANGES.minutes);

/** A goal's limits; `null`: none of that sort. */
export const Limits = obj({
	tokens: union([Tokens, nul()]),
	turns: union([Turns, nul()]),
	minutes: union([Minutes, nul()]),
});
export type Limits = Static<typeof Limits>;

/** What an edit names; anything left out stays as it is. */
export const GoalEdit = obj({
	objective: opt(str({ min: 1, max: OBJECTIVE_MAX })),
	rubric: opt(str({ max: OBJECTIVE_MAX })),
	tokens: opt(union([Tokens, nul()])),
	turns: opt(union([Turns, nul()])),
	minutes: opt(union([Minutes, nul()])),
});
export type GoalEdit = Static<typeof GoalEdit>;

/**
 * Where a goal stands. `active` is the only one the agent is kept going in. `paused`, `blocked` and `budget_limited`
 * wait for a person's Resume; `complete` and `stopped` are final.
 */
export const GoalStatus = oneOf("active", "paused", "blocked", "budget_limited", "complete", "stopped");
export type GoalStatus = Static<typeof GoalStatus>;

/**
 * Why a goal is where it stands. While active, `none`, or `resumed` once a person answered the agent's block, until the
 * next word on a turn. `raised`: paused since a person lifted the limit that stopped it.
 */
export const GoalReason = oneOf(
	"none",
	"person",
	"interrupted",
	"raised",
	"resumed",
	"agent",
	"no_progress",
	"tokens",
	"turns",
	"minutes",
	"evidence",
);
export type GoalReason = Static<typeof GoalReason>;

/** The fields of `GoalView`. */
export const VIEW_FIELDS = {
	objective: str(),
	/** What must hold for the goal to be complete; empty: the objective alone. */
	rubric: str(),
	status: GoalStatus,
	reason: GoalReason,
	/** The agent's last words on it: its newest checkpoint, what blocks it, or its evidence. */
	note: str(),
	/** Once complete: the plan's open steps the agent left, as no part of the goal. */
	leftOpen: arr(str()),
	limits: Limits,
	/** Tokens used: what the models read for the first time and wrote, in every conversation of the session. */
	tokens: int({ min: 0 }),
	/** Turns started. */
	turns: int({ min: 0 }),
	/** How long its clock ran before `activeSince`. */
	activeMs: int({ min: 0 }),
	/** Since when its clock runs: while it is active, and to the end of the turn a pause leaves. `null`: it stands still. */
	activeSince: union([EpochMs, nul()]),
	/** Turns in a row without progress. */
	strikes: int({ min: 0 }),
	/** Whether a turn it started is still going (a paused goal's last turn finishes). */
	working: bool(),
	/** The conversation its turns run in (empty before the first). */
	conversation: str(),
};

/** A goal as everyone who may read it sees it. */
export const GoalView = obj(VIEW_FIELDS);
export type GoalView = Static<typeof GoalView>;

/** How a turn ended, as the worker saw it. */
export const TurnOutcome = oneOf("done", "failed", "interrupted");
export type TurnOutcome = Static<typeof TurnOutcome>;

const Objective = str({ min: 1, max: OBJECTIVE_MAX });
export const Note = str({ min: 1, max: NOTE_MAX });

/** The agent's word on a turn: whether it made progress, and what. */
export const CHECKPOINT_FIELDS = { progress: bool(), summary: Note };
export const GoalCheckpoint = obj(CHECKPOINT_FIELDS);

/** The agent's word that the goal is reached; `leftOpen`: the plan's open steps that are other work. */
export const GoalCompletion = obj({
	evidence: Note,
	leftOpen: opt(arr(str({ max: STEP_MAX }), { max: LEFT_MAX })),
});
export type GoalCompletion = Static<typeof GoalCompletion>;

/** What the worker says as a turn starts: where it runs, the session's token count and its plan's finished steps. */
export const TurnStart = obj({
	conversation: str({ min: 1, max: 256 }),
	tokens: int({ min: 0 }),
	planDone: int({ min: 0 }),
});
export type TurnStart = Static<typeof TurnStart>;

/** What the worker says as a turn ends. */
export const TurnEnd = obj({
	turn: int({ min: 1 }),
	outcome: TurnOutcome,
	tokens: int({ min: 0 }),
	planDone: int({ min: 0 }),
	note: opt(Note),
});
export type TurnEnd = Static<typeof TurnEnd>;

/** What a goal is made with. */
export const INPUT_FIELDS = {
	objective: Objective,
	rubric: opt(str({ max: OBJECTIVE_MAX })),
	tokens: opt(union([Tokens, nul()])),
	/** Left out: `DEFAULT_TURNS`; `null`: none, which only a person may choose. */
	turns: opt(union([Turns, nul()])),
	minutes: opt(union([Minutes, nul()])),
};
export const GoalInput = obj(INPUT_FIELDS);
export type GoalInput = Static<typeof GoalInput>;

/** A goal's one view. */
export const GoalScreen = goalsPlugin.view("goal");

/** A goal: made active, it keeps its session's agent working until it is complete, stopped or out of limits. */
export const GoalKind = goalsPlugin.thing("goal", {
	version: 1,
	make: { atLeast: editor },
	state: { goal: GoalView },
	methods: {
		/** No turn starts from now on; the one under way finishes. */
		pause: method(),
		/** Active again, with no strikes; refused while a limit is still used up. */
		resume: method(),
		/** Ends the goal for good and its turn under way. */
		stop: method(),
		/** Changes the objective, the rubric and the limits given; `null` takes a limit away. */
		edit: method(GoalEdit),
		/** The agent's word on the turn under way. */
		checkpoint: method(GoalCheckpoint, GoalView),
		/** The agent can't go on without a person. */
		block: method(obj({ why: Note }), GoalView),
		/** The goal is reached, as `evidence` shows. */
		complete: method(GoalCompletion, GoalView),
		/** The worker's: starts the next turn if the goal still wants one. */
		beginTurn: method(TurnStart, GoalView),
		/** The worker's: someone stopped the agent, so an active goal pauses. */
		interrupt: method(obj({}), GoalView),
		/** The worker's: the session's token count now, and the time. */
		meter: method(obj({ tokens: int({ min: 0 }) }), GoalView),
		/** The worker's: turn `turn` ended; `note` says why one failed. */
		endTurn: method(TurnEnd, GoalView),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["goal"], atLeast: viewer },
		steer: {
			label: messages.message("tickSteer"),
			for: "people",
			gives: ["read", "pause", "resume", "stop", "edit"],
			atLeast: editor,
		},
		report: {
			label: messages.message("tickReport"),
			for: "agents",
			gives: ["read", "checkpoint", "block", "complete"],
			atLeast: editor,
		},
		drive: {
			label: messages.message("tickDrive"),
			for: "agents",
			gives: ["read", "beginTurn", "interrupt", "meter", "endTurn"],
			atLeast: editor,
		},
	},
	input: GoalInput,
});

export type GoalId = IdOf<typeof GoalKind>;
export const GoalId = str<GoalId>();

/** A turn's input in the transcript: which one it is, and of how many (0: no turn limit). */
export const GoalTurn = goalsPlugin.entry<{ readonly turn: number; readonly of: number }>("turn");

/** What the agent was told of goal `goal`: what it is while `active`, or that it no longer is. */
export const GoalTold = goalsPlugin.entry<{ readonly goal: GoalId; readonly active: boolean }>("told");

/** Whether a goal in `status` may still go on (or is waiting to): a session has one at a time. */
export function unfinished(status: GoalStatus): boolean {
	return status !== "complete" && status !== "stopped";
}

/** How long the goal's clock has run at `now`. */
export function activeFor(goal: Pick<GoalView, "activeMs" | "activeSince">, now: number): number {
	return goal.activeMs + (goal.activeSince === null ? 0 : Math.max(0, now - goal.activeSince));
}

/** The limit that cuts a turn off (tokens or time) and is used up at `now`, if any. */
export function cutBy(
	goal: Pick<GoalView, "limits" | "tokens" | "activeMs" | "activeSince">,
	now: number,
): "tokens" | "minutes" | undefined {
	const { tokens, minutes } = goal.limits;
	if (tokens !== null && goal.tokens >= tokens) return "tokens";
	if (minutes !== null && activeFor(goal, now) >= minutes * 60_000) return "minutes";
	return undefined;
}
