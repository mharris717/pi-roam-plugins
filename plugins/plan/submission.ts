// What the pane's Submit plan and Continue say to the agent, as the person who pressed it.

import type { Plan, PlanStep } from "./contract.ts";

/** The step to work on next: the one in progress, else the first pending; `undefined`: nothing left to do. */
export function nextStep(plan: readonly PlanStep[]): PlanStep | undefined {
	return plan.find(({ status }) => status === "in_progress") ?? plan.find(({ status }) => status === "pending");
}

/** Whether work on `plan` has begun. */
export const begun = (plan: readonly PlanStep[]): boolean => plan.some(({ status }) => status !== "pending");

/** The message for `plan`; `undefined` while no step is left. */
export function buildPlanSubmissionPrompt({ plan }: Pick<Plan, "plan">): string | undefined {
	const next = nextStep(plan);
	if (next === undefined) return undefined;
	const start = begun(plan) ? "Continue with this session's plan" : "Work through this session's plan";
	return (
		`${start}, from this step on: ${next.step}\n\n` +
		"Mark a step in progress when you start it and completed once it is done."
	);
}
