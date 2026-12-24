// A goal's rules: each step takes the row as stored and answers the row to store. No clock, store or access here, so
// the same few functions say when a goal starts a turn, when it stops by itself and what a person may do with it.
import { bool, type EpochMs, int, nul, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import {
	activeFor,
	cutBy,
	DEFAULT_TURNS,
	type GoalCompletion,
	type GoalEdit,
	type GoalInput,
	type GoalReason,
	type GoalStatus,
	MAX_STRIKES,
	type TurnEnd,
	type TurnStart,
	unfinished,
	VIEW_FIELDS,
} from "./contract.ts";

/** A goal as stored: what everyone sees, and what the rules compare with. */
export const GoalRow = obj({
	...VIEW_FIELDS,
	/** The session's token count at the last reading; `null`: not counting, so the next reading only starts it. */
	meter: union([int({ min: 0 }), nul()]),
	/** Whether the agent reported progress in the turn under way. */
	progressed: bool(),
	/** The newest summary that counted as progress, so the same words don't count twice. */
	lastProgress: str(),
	/** How many plan steps were done when the turn started. */
	planDone: int({ min: 0 }),
});
export type GoalRow = Static<typeof GoalRow>;

/** Why a step was refused; the server words it. */
export type Refusal = "finished" | "notActive" | "alreadyActive" | "tokensUsed" | "turnsUsed" | "minutesUsed";

export type Step = { readonly row: GoalRow } | { readonly refused: Refusal };

export function start(input: GoalInput, now: EpochMs): GoalRow {
	return {
		objective: input.objective.trim(),
		rubric: (input.rubric ?? "").trim(),
		status: "active",
		reason: "none",
		note: "",
		leftOpen: [],
		limits: {
			tokens: input.tokens ?? null,
			turns: input.turns === undefined ? DEFAULT_TURNS : input.turns,
			minutes: input.minutes ?? null,
		},
		tokens: 0,
		turns: 0,
		activeMs: 0,
		activeSince: now,
		strikes: 0,
		working: false,
		conversation: "",
		meter: null,
		progressed: false,
		lastProgress: "",
		planDone: 0,
	};
}

/** The statuses that end the turn under way at once; in the others it finishes. */
const CUTS: readonly GoalStatus[] = ["budget_limited", "stopped"];

/** `row` no longer active: its clock and its tokens stand still once no turn of it is under way. */
function leaveActive(row: GoalRow, status: Exclude<GoalStatus, "active">, reason: GoalReason, now: EpochMs): GoalRow {
	const left = { ...row, status, reason, meter: row.working ? row.meter : null };
	return row.working && !CUTS.includes(status) ? left : clockStopped(left, now);
}

const clockStopped = (row: GoalRow, now: EpochMs): GoalRow => ({
	...row,
	activeMs: activeFor(row, now),
	activeSince: null,
});

/** The limit `row` has used up, if any. Turns count only between turns: the last one allowed may finish. */
function usedUp(row: GoalRow, now: EpochMs): "tokens" | "turns" | "minutes" | undefined {
	const { turns } = row.limits;
	const cut = cutBy(row, now);
	if (cut !== undefined) return cut;
	if (turns !== null && !row.working && row.turns >= turns) return "turns";
	return undefined;
}

/** Whether the goal is in a turn the agent may still finish and report: an active goal's, or one a pause left. */
const reportable = (row: GoalRow) => row.status === "active" || (row.status === "paused" && row.working);

/** A blocked or finished goal keeps its status: only its turn, where one goes on, is cut off (`GoalDriver`). */
function withinLimits(row: GoalRow, now: EpochMs): GoalRow {
	if (!reportable(row)) return row;
	const limit = usedUp(row, now);
	return limit === undefined ? row : leaveActive(row, "budget_limited", limit, now);
}

/** Counts what the session used since the last reading. A lower count than before (a new store) starts over. */
function counted(row: GoalRow, tokens: number): GoalRow {
	if (row.status !== "active" && !row.working) return row;
	const used = row.meter === null ? 0 : Math.max(0, tokens - row.meter);
	return { ...row, tokens: row.tokens + used, meter: tokens };
}

export function meter(row: GoalRow, tokens: number, now: EpochMs): GoalRow {
	return withinLimits(counted(row, tokens), now);
}

export function beginTurn(row: GoalRow, { conversation, tokens, planDone }: TurnStart, now: EpochMs): GoalRow {
	const read = meter(row, tokens, now);
	if (read.status !== "active" || read.working) return read;
	return { ...read, working: true, turns: read.turns + 1, conversation, planDone, progressed: false };
}

export function endTurn(row: GoalRow, { turn, outcome, tokens, planDone, note }: TurnEnd, now: EpochMs): GoalRow {
	// Told twice (a worker that restarted before it heard the answer): the turn has ended already.
	if (!row.working || row.turns !== turn) return row;
	const ended: GoalRow = { ...counted(row, tokens), working: false };
	if (ended.status !== "active") return clockStopped({ ...ended, meter: null }, now);
	if (outcome === "interrupted") return leaveActive(ended, "paused", "interrupted", now);
	// Also of a turn that failed: what it reported before it did is done.
	const progressed = row.progressed || planDone > row.planDone;
	const strikes = progressed ? 0 : row.strikes + 1;
	const probed: GoalRow = { ...ended, reason: "none", strikes, note: note ?? ended.note };
	if (strikes >= MAX_STRIKES) return leaveActive(probed, "blocked", "no_progress", now);
	return withinLimits(probed, now);
}

export function checkpoint(row: GoalRow, { progress, summary }: { progress: boolean; summary: string }): Step {
	if (!reportable(row)) return { refused: "notActive" };
	const note = summary.trim();
	const reason = row.reason === "resumed" ? "none" : row.reason;
	const counts = progress && note !== row.lastProgress;
	return {
		row: counts ? { ...row, note, reason, progressed: true, lastProgress: note } : { ...row, note, reason },
	};
}

/** Also of a blocked goal: what the agent needs may be another thing once a person has answered. */
export function block(row: GoalRow, why: string, now: EpochMs): Step {
	if (!reportable(row) && row.status !== "blocked") return { refused: "notActive" };
	return { row: leaveActive({ ...row, note: why.trim() }, "blocked", "agent", now) };
}

/** Also of a goal that waits for a person: they may have had it finished in the chat, with no Resume. */
export function complete(row: GoalRow, { evidence, leftOpen = [] }: GoalCompletion, now: EpochMs): Step {
	if (!unfinished(row.status)) return { refused: "finished" };
	const reached: GoalRow = { ...row, note: evidence.trim(), leftOpen: [...leftOpen], strikes: 0 };
	return { row: leaveActive(reached, "complete", "evidence", now) };
}

export function pause(row: GoalRow, now: EpochMs): Step {
	if (!unfinished(row.status)) return { refused: "finished" };
	if (row.status !== "active") return { refused: "notActive" };
	return { row: leaveActive(row, "paused", "person", now) };
}

/** Someone stopped the agent while the goal was active, whatever it was at work on. */
export function interrupt(row: GoalRow, now: EpochMs): GoalRow {
	return row.status === "active" ? leaveActive(row, "paused", "interrupted", now) : row;
}

export function stop(row: GoalRow, now: EpochMs): Step {
	if (!unfinished(row.status)) return { refused: "finished" };
	return { row: leaveActive(row, "stopped", "person", now) };
}

export function resume(row: GoalRow, now: EpochMs): Step {
	if (!unfinished(row.status)) return { refused: "finished" };
	if (row.status === "active") return { refused: "alreadyActive" };
	const limit = usedUp(row, now);
	if (limit !== undefined) return { refused: `${limit}Used` };
	const reason = row.reason === "agent" ? "resumed" : "none";
	// The clock still runs where the turn a pause left hasn't ended.
	return { row: { ...row, status: "active", reason, strikes: 0, activeSince: row.activeSince ?? now } };
}

/** What a person changed. A new objective or rubric is a new thing to try: the no-progress count starts over. */
export function edit(row: GoalRow, change: GoalEdit, now: EpochMs): Step {
	if (!unfinished(row.status)) return { refused: "finished" };
	const { tokens = row.limits.tokens, turns = row.limits.turns, minutes = row.limits.minutes } = change;
	const objective = change.objective?.trim() || row.objective;
	const rubric = change.rubric?.trim() ?? row.rubric;
	const same = objective === row.objective && rubric === row.rubric;
	const strikes = same ? row.strikes : 0;
	const edited: GoalRow = { ...row, objective, rubric, strikes, limits: { tokens, turns, minutes } };
	if (edited.status === "budget_limited" && usedUp(edited, now) === undefined)
		return { row: { ...edited, status: "paused", reason: "raised" } };
	return { row: withinLimits(edited, now) };
}
