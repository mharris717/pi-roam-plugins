// The agent's plan tools, behind code mode in the namespace `rcarmo__plan__tools`. Each acts on its own session's plan
// for the call (`chord`) and answers the plan as it is then, so a change needs no read after it.

import { type Context, invalid, obj, type SessionId } from "@earendil-works/pi-roam/v1";
import { chord, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { EDIT, PATCH, Plan, type PlanChange, SessionPlan, UPDATE, WRITE } from "./contract.ts";
import type { PlanSeen } from "./plan-seen.ts";
import { planTool } from "./tool-names.ts";

/** The namespace's one line in every request's `codemode` section, which cuts a longer one. */
export const PLAN_DESCRIPTION =
	"This session's plan, a checklist people see and change. For work of several steps, write it first.";

/** What every plan tool needs, on demand (`api("rcarmo__plan__tools")`). Code mode drops more than 400 characters. */
export const PLAN_INSTRUCTIONS =
	"Mark a step in_progress when you start it and completed once done; one is in progress at a time. People change the " +
	"plan too. Keep their changes: patch steps by `match`, and never bring back a step they removed. Every tool answers " +
	"the plan: { revision, markdown, explanation, plan: [{ step, status }], updated }. With `revision`, a change is " +
	"refused if the plan moved on since.";

/** The plan tools of session `session`, for its main conversation; `seen` keeps what each conversation saw last. */
export function planTools(session: () => SessionId, seen: PlanSeen): CodeModeTool[] {
	const change = async (
		asked: PlanChange,
		{ conversationId }: Pick<ToolExecutionApi, "conversationId">,
		context: Context,
	) =>
		answered(
			await seen.change(conversationId, asked, (over) =>
				chord(async (ctx) => {
					// The session's own worker always has Edit (`server.ts`).
					const held = await ctx.get(SessionPlan, { session: session() });
					try {
						return await held.change!(over, ctx);
					} catch (error) {
						// The agent named no revision: it is told what happened, not a number it never gave.
						if (over.revision === asked.revision || held.plan.value.revision === over.revision) throw error;
						throw invalid(
							"args",
							"plan: someone changed the plan since you last saw it (nothing was changed): go by the plan as it " +
								"is now, and name steps by `match`",
						);
					}
				}, context),
			),
		);
	const read = (tool: "read" | "get", description: string) =>
		defineTool({
			name: planTool(tool),
			description,
			parameters: obj({}),
			structuredOutputSchema: Plan,
			replay: "safe",
			scope: "main",
			execute: async (_args, { conversationId }, context) => {
				const plan = await chord(
					async (ctx) => (await ctx.get(SessionPlan, { session: session() })).plan.value,
					context,
				);
				seen.saw(conversationId, plan.revision);
				return answered(plan);
			},
		});
	const write = (tool: "write" | "set", description: string) =>
		defineTool({
			name: planTool(tool),
			description,
			parameters: obj(WRITE),
			structuredOutputSchema: Plan,
			scope: "main",
			execute: async (args, api, context) => change({ kind: "write", ...args }, api, context),
		});
	return [
		read("read", "Reads this session's plan as it is now: its Markdown, and its explanation and steps as data."),
		read("get", "The same as `read`."),
		defineTool({
			name: planTool("patch"),
			description:
				"Changes single steps of the plan by `patches`, all or none, the rest kept: `add` a `step` (at the end; or " +
				"`position` start or end, or `before` or `after` a step), `update` a step's `step` text or `status`, or " +
				"`remove` one. Name a step by `match`, text only it has, or by `index` (from 1, counted before the call).",
			parameters: obj(PATCH),
			structuredOutputSchema: Plan,
			scope: "main",
			execute: async (args, api, context) => change({ kind: "patch", ...args }, api, context),
		}),
		defineTool({
			name: planTool("update"),
			description:
				"Replaces the whole plan with an `explanation`, if any, and the steps in `plan`. Only its heading stays. " +
				"Start from the plan as it is now: people's changes stay, and a step they removed stays gone.",
			parameters: obj(UPDATE),
			structuredOutputSchema: Plan,
			scope: "main",
			execute: async (args, api, context) => change({ kind: "update", ...args }, api, context),
		}),
		defineTool({
			name: planTool("edit"),
			description:
				"Edits the plan's Markdown by `edits`, all or none: `replace` an `oldText` with `newText`, `delete` an " +
				"`oldText`, put `text` with `insert_after` or `insert_before` an `anchorText`, or `append` or `prepend` " +
				"`text`. `oldText` and `anchorText` occur in it exactly once and don't overlap.",
			parameters: obj(EDIT),
			structuredOutputSchema: Plan,
			scope: "main",
			execute: async (args, api, context) => change({ kind: "edit", ...args }, api, context),
		}),
		write(
			"write",
			"Writes the whole plan as Markdown: steps are task list lines (`- [ ] pending`, `- [-] in progress`, " +
				"`- [x] completed`), any other text is kept as notes. " +
				"Start from the plan as it is now: people's changes stay.",
		),
		write("set", "The same as `write`."),
	];
}
