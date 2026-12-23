// What the model reads about a goal: the section that stands in its prompt while the goal is active, and the input each
// turn starts with. The section never changes during a goal, so the provider's cache of the prompt holds; the numbers
// that do change are in the turns.
import { agentTool, epochNow } from "@earendil-works/pi-roam/v1";
import { activeFor, GoalKind, type GoalView, MAX_STRIKES } from "./contract.ts";
import { doneIn, openIn } from "./plan-checklist.ts";
import type { PlanStep } from "./plan-contract.ts";

export const CHECKPOINT = agentTool(GoalKind.name, "checkpoint");
export const COMPLETE = agentTool(GoalKind.name, "complete");
export const BLOCK = agentTool(GoalKind.name, "block");

/** How many open plan steps a turn names. */
const STEPS_SHOWN = 5;

/** The prompt section of goal `goal`. */
export function goalSection(goal: string, view: GoalView): string {
	const lines = [
		`This session works towards a goal (id \`${goal}\`). You are given turns until it is complete, a limit is used up, or ${MAX_STRIKES} turns in a row make no progress. Its tools take that id as \`goal\`. What people wrote:`,
		`<objective>\n${escaped(view.objective)}\n</objective>`,
	];
	if (view.rubric !== "") lines.push(`<complete_when>\n${escaped(view.rubric)}\n</complete_when>`);
	lines.push(
		[
			"In each turn:",
			"- Do the next piece of work that brings the goal closer, with your tools. Don't ask whether to go on.",
			`- Before you end the turn, call \`${CHECKPOINT}\` once: \`progress: true\` only for a result that is really there (a change made, a check passed, a question answered), and say which.`,
			`- When the goal is reached, check it against the current state, then call \`${COMPLETE}\` with the evidence. A plan or an intention is no evidence.`,
			`- When only a person can unblock you (a decision, access, a missing fact), call \`${BLOCK}\` and say what you need.`,
			"Only people change the goal's limits, or resume or stop it.",
		].join("\n"),
	);
	return lines.join("\n\n");
}

/** The input of the turn `view` has just started. */
export function turnInput(view: GoalView, plan: readonly PlanStep[] | undefined): string {
	const { limits, turns, tokens, strikes, note } = view;
	const lines = [
		turns === 1
			? "Start on the goal."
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
	if (turns > 1 && note !== "") lines.push(`Last checkpoint: ${note}`);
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
				`Every step is done, which is not yet the goal: check the objective against what is there now, then call \`${COMPLETE}\`, or add the steps that are still missing.`,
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

/** `steps` as a list, the first few named. */
export function stepList(steps: readonly PlanStep[]): string {
	const shown = steps
		.slice(0, STEPS_SHOWN)
		.map(({ step, status }) => `- ${step}${status === "in_progress" ? " (in progress)" : ""}`);
	if (steps.length > STEPS_SHOWN) shown.push(`- and ${steps.length - STEPS_SHOWN} more`);
	return shown.join("\n");
}

/** People's words inside a tag: they can't close it. */
function escaped(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
