// What the model reads about a goal: what it is, told once and again when people change it (`goal-context.ts`), and the
// input each turn starts with, which has the numbers that change.
import { agentTool, epochNow } from "@earendil-works/pi-roam/v1";
import { activeFor, GoalKind, type GoalStatus, type GoalView, MAX_STRIKES } from "./contract.ts";
import { goalName } from "./draft.ts";
import { doneIn, openIn } from "./plan-checklist.ts";
import type { PlanStep } from "./plan-contract.ts";

export const CHECKPOINT = agentTool(GoalKind.name, "checkpoint");
export const COMPLETE = agentTool(GoalKind.name, "complete");
export const BLOCK = agentTool(GoalKind.name, "block");

/** How many open plan steps a turn names. */
const STEPS_SHOWN = 5;

/** What the agent is told of the active goal `goal`. The words depend on what people wrote alone. */
export function goalBrief(goal: string, view: GoalView): string {
	const lines = [
		`This session works towards a goal now (id \`${goal}\`). You are given turns until it is complete, a limit is used up, or ${MAX_STRIKES} turns in a row make no progress. Its tools take that id as \`goal\`. What people wrote:`,
		`<objective>\n${escaped(view.objective)}\n</objective>`,
	];
	if (view.rubric !== "") lines.push(`<complete_when>\n${escaped(view.rubric)}\n</complete_when>`);
	lines.push(
		[
			"In each turn:",
			"- Do the next piece of work that brings the goal closer, with your tools. Don't ask whether to go on.",
			`- Before you end the turn, call \`${CHECKPOINT}\` once: \`progress: true\` only for a result that is really there (a change made, a check passed, a question answered), and say which.`,
			`- When the goal is reached, check it against the current state, then call \`${COMPLETE}\` with the evidence. A plan or an intention is no evidence.`,
			"- Steps of the session's plan that are no part of the goal belong to people or other work: don't do, change, mark or remove them. `complete` takes them in `leave`.",
			`- When only a person can unblock you (a decision, access, a missing fact), call \`${BLOCK}\` and say what you need.`,
			"Only people change the goal's limits, or resume or stop it.",
		].join("\n"),
	);
	return `<goal>\n${lines.join("\n\n")}\n</goal>`;
}

/** What an agent does with a goal that waits for a person, who may well just answer in the chat. */
const WAITS = `You get no more turns of it until a person resumes it. If people have you finish it in the chat, do, and call \`${COMPLETE}\` with the evidence once it is reached.`;
const ENDS = "Don't call its tools any more, and don't work on it unless a person asks you to.";

/** Why a goal in each status takes no turns, and what that means for the agent. */
const OVER: Record<Exclude<GoalStatus, "active" | "paused">, string> = {
	blocked: `is blocked until a person helps. ${WAITS}`,
	budget_limited: `has used up a limit. ${WAITS}`,
	complete: `is complete. ${ENDS}`,
	stopped: `was stopped. ${ENDS}`,
};

/** What the agent is told once goal `goal` is active no longer (without a status: it was removed). */
export function goalOver(goal: string, status: GoalStatus | undefined): string {
	// Pause lets the turn under way end.
	if (status === "paused")
		return `<goal>\nPeople paused the goal \`${goal}\`. If you are in a turn of it, bring that to an end and report it as you would have. Start nothing new for it. ${WAITS}\n</goal>`;
	const why = status === undefined || status === "active" ? `is gone. ${ENDS}` : OVER[status];
	return `<goal>\nThe goal \`${goal}\` ${why}\n</goal>`;
}

/** The input of the turn `view` has just started. */
export function turnInput(view: GoalView, plan: readonly PlanStep[] | undefined): string {
	const { limits, turns, tokens, strikes, note, reason } = view;
	const lines = [
		turns === 1
			? `Start on the goal: ${escaped(goalName(view.objective))}`
			: "Go on with the goal: look at what is there now and do the next piece of work.",
	];
	const used = [`turn ${turns}${limits.turns === null ? "" : ` of ${limits.turns}`}`];
	if (limits.tokens !== null) used.push(`${tokens} of ${limits.tokens} tokens used`);
	if (limits.minutes !== null)
		used.push(`${Math.floor(activeFor(view, epochNow()) / 60_000)} of ${limits.minutes} minutes used`);
	lines.push(`Budget: ${used.join(", ")}.`);
	if (limits.turns !== null && turns >= limits.turns)
		lines.push("This is the last turn: leave the work in a good state and say what is left.");
	else if (closeToLimit(view))
		lines.push(
			"Less than a fifth of the budget is left, and work is cut off where it runs out: finish what is open, leave it in a good state, and let your checkpoint say what is left.",
		);
	if (reason === "resumed") lines.push(`A person resumed the goal after you said what you need: ${note}`);
	else if (turns > 1 && note !== "") lines.push(`Last checkpoint: ${note}`);
	if (strikes > 0) {
		const left = MAX_STRIKES - strikes;
		lines.push(
			`${strikes === 1 ? "The last turn" : `The last ${strikes} turns`} reported no progress. After ${left} more like that the goal stops: try another way, or call \`${BLOCK}\`.`,
		);
	}
	if (plan !== undefined && plan.length > 0) {
		const open = openIn(plan);
		lines.push(`Plan: ${doneIn(plan)} of ${plan.length} steps done.${open.length === 0 ? "" : " Open:"}`);
		if (open.length > 0) lines.push(stepList(open));
		else
			lines.push(
				`Every step is done, which is not yet the goal. If the plan was for this goal, check the objective against what is there now, then call \`${COMPLETE}\`, or add the steps that are still missing. If it is from earlier work, write a new one or leave it.`,
			);
	}
	return lines.join("\n");
}

/** From here on a turn is told to wrap up. */
const CLOSE = 0.8;

/** Whether a limit that cuts a turn off (tokens or time) is nearly used up. */
function closeToLimit({ limits, tokens, ...clock }: GoalView): boolean {
	const near = (used: number, limit: number | null) => limit !== null && used >= limit * CLOSE;
	return near(tokens, limits.tokens) || near(activeFor(clock, epochNow()) / 60_000, limits.minutes);
}

/** How many a refused completion names: the agent needs their words. */
const STEPS_REFUSED = 50;

/** Why a goal isn't complete yet: the plan steps `open`, and what to do about each without touching another's. */
export function stepsOpen(open: readonly PlanStep[]): string {
	return [
		`goals: the session's plan still has open steps:\n${stepList(open, STEPS_REFUSED)}`,
		"Finish and mark the ones that belong to this goal.",
		"The others are not yours: leave them in the plan just as they are, and call this again with them in `leave`, word for word, along with any you named already.",
		`If a step of this goal is a person's to do, the goal isn't complete: call \`${BLOCK}\` instead.`,
	].join("\n");
}

/** `steps` as a list, the first `most` named. */
function stepList(steps: readonly PlanStep[], most = STEPS_SHOWN): string {
	const shown = steps
		.slice(0, most)
		.map(({ step, status }) => `- ${step}${status === "in_progress" ? " (in progress)" : ""}`);
	if (steps.length > most) shown.push(`- and ${steps.length - most} more`);
	return shown.join("\n");
}

/** People's words inside a tag: they can't close it. */
function escaped(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
