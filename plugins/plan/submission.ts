// What the pane's Submit plan and Continue say to the agent, as the person who pressed it.

import type { PlanStep } from "./contract.ts";

/** Whether work on `plan` has begun. */
export const begun = (plan: readonly PlanStep[]): boolean => plan.some(({ status }) => status !== "pending");

/** How that message begins. */
export const SUBMISSION = "Use this session plan as the working plan.";

/** The message that hands the agent the plan `markdown` (piclaw's, naming this plugin's tools). */
export function buildPlanSubmissionPrompt(markdown: string): string {
	// Longer than any run of backticks in the plan, so none of them ends it.
	const fence = "`".repeat(Math.max(3, ...[...markdown.matchAll(/`+/g)].map(([run]) => run.length + 1)));
	return [
		SUBMISSION,
		"",
		"- Continue with the next relevant item.",
		"- Update the plan as work changes or completes.",
		"- Prefer the plan tools' `patch` for small changes and `update` for a full new list.",
		"- Use `write` only for a full rewrite of the Markdown.",
		"- Keep at most one item in progress (`[-]`).",
		"- Report periodically on progress and next steps.",
		"- If a newer plan follows this message, go by that one.",
		"",
		`${fence}markdown`,
		markdown.trimEnd(),
		fence,
	].join("\n");
}
