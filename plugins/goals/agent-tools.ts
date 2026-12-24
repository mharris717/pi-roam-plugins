// The agent's tools on goals (`rcarmo__goals__goal__*`), for the session's own conversations, never a subagent's: `make`
// one, `read` it, and say how it goes: `checkpoint`, `block`, `complete`. Pausing, resuming, stopping and the limits are
// people's: no tool offers them. `complete` is refused while the
// session's plan has open steps the agent doesn't name as other work: a finished goal is never stuck behind them, and the
// agent has no reason to touch them.
import { agentTool, arr, forbidden, obj, opt, str, Workspace } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type KindTool,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	CHECKPOINT_FIELDS,
	DEFAULT_TURNS,
	GoalId,
	GoalKind,
	GoalView,
	INPUT_FIELDS,
	LEFT_MAX,
	MAX_STRIKES,
	Note,
	STEP_MAX,
} from "./contract.ts";
import { type PlanChecklist, splitOpen } from "./plan-checklist.ts";
import { stepsOpen } from "./turn-text.ts";

/** Where a goal's id comes from, as the tools' descriptions say it. */
const GOAL_FROM = `\`goal\` from your prompt, ${agentTool(Workspace.name, "things")} or a make's answer`;

export function goalTools(here: SessionObjects["here"], plan: PlanChecklist): readonly KindTool[] {
	return [make(here), read(), checkpoint(), block(), complete(plan)];
}

function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		scope: "main",
		description:
			"Sets a goal for this session, when a person asks you to keep working until something is done: you are then given turn after turn until it is " +
			`complete. \`turns\` limits it (${DEFAULT_TURNS} when left out), \`tokens\` and \`minutes\` too when given. ` +
			`A session has one unfinished goal at a time. Answers \`{ goal }\`. ${MAKER_NOTE}`,
		parameters: obj({ name: str({ min: 1, max: 200 }), ...INPUT_FIELDS }),
		structuredOutputSchema: obj({ goal: GoalId }),
		subject: ({ name }) => ({ name: name ?? null }),
		execute: async ({ name, ...input }, _api, context) =>
			answered({
				goal: await chord((ctx) => makeAsAgents(here, undefined, GoalKind, { name, input }, ctx), context),
			}),
	});
}

function read() {
	return defineTool({
		name: "read",
		scope: "main",
		description: `Reads a goal: its objective, status, limits and what it has used (${GOAL_FROM}).`,
		parameters: obj({ goal: GoalId }),
		structuredOutputSchema: GoalView,
		replay: "safe",
		execute: async ({ goal }, _api, context) =>
			answered(await chord(async (ctx) => (await getThingWith(GoalKind, goal, "read", ctx)).goal.value, context)),
	});
}

function checkpoint() {
	return defineTool({
		name: "checkpoint",
		scope: "main",
		description:
			"Says how the turn went, once before it ends. `progress: true` only for a result that is there now, which " +
			`\`summary\` names; ${MAX_STRIKES} turns in a row without one stop the goal. Repeating the last summary counts ` +
			`as none. Answers the goal (${GOAL_FROM}).`,
		parameters: obj({ goal: GoalId, ...CHECKPOINT_FIELDS }),
		structuredOutputSchema: GoalView,
		execute: async ({ goal, ...said }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(GoalKind, goal, "report", ctx)).checkpoint(said, ctx),
					context,
				),
			),
	});
}

function block() {
	return defineTool({
		name: "block",
		scope: "main",
		description:
			"Stops the goal until a person resumes it, because only they can unblock it: `why` says what you need from " +
			`them. End your turn after it. Answers the goal (${GOAL_FROM}).`,
		parameters: obj({ goal: GoalId, why: Note }),
		structuredOutputSchema: GoalView,
		execute: async ({ goal, why }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(GoalKind, goal, "report", ctx)).block({ why }, ctx),
					context,
				),
			),
	});
}

function complete(plan: PlanChecklist) {
	return defineTool({
		name: "complete",
		scope: "main",
		description:
			"Ends the goal as reached, for good: `evidence` says what you checked and what it showed. Refused while the " +
			"session's plan has open steps, unless `leave` names, word for word, each one that is no part of this goal " +
			`(people see which). Answers the goal (${GOAL_FROM}).`,
		parameters: obj({ goal: GoalId, evidence: Note, leave: opt(arr(str())) }),
		structuredOutputSchema: GoalView,
		execute: async ({ goal, evidence, leave = [] }, _api, context) => {
			await plan.loaded(context);
			const { left, open } = splitOpen(plan.steps ?? [], leave);
			if (open.length > 0) throw forbidden(stepsOpen(open));
			// Cut to what the goal keeps: more than anyone reads on its card.
			const leftOpen = left.slice(0, LEFT_MAX).map(({ step }) => step.slice(0, STEP_MAX));
			return answered(
				await chord(
					async (ctx) => (await getThingWith(GoalKind, goal, "report", ctx)).complete({ evidence, leftOpen }, ctx),
					context,
				),
			);
		},
	});
}
