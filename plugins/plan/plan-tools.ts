// The agent's plan tools, behind code mode in the namespace `rcarmo__plan__tools`. Each acts on its own session's plan
// for the call (`chord`) and answers the plan as it is then, so a change needs no read after it.

import { obj, type SessionId } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { EDIT, PATCH, Plan, type PlanChange, SessionPlan, UPDATE, WRITE } from "./contract.ts";
import { planTool } from "./tool-names.ts";

/** The namespace's one line in every request's `codemode` section. */
export const PLAN_DESCRIPTION =
	"This session's plan: a checklist people follow and change beside the chat. For work of several steps, write one " +
	"first and keep its statuses current.";

/** What every plan tool needs, on demand (`api("rcarmo__plan__tools")`). Code mode drops more than 400 characters. */
export const PLAN_INSTRUCTIONS =
	"Mark a step in_progress when you start it and completed once it is done; one step is in progress at a time. People " +
	"change the plan too, so patch steps rather than writing it all again. Every tool answers the plan: { revision, " +
	"markdown, explanation, plan: [{ step, status }], updated }. A change with `revision` is refused if the plan moved on since.";

/** The plan tools of session `session`, for its main conversation. */
export function planTools(session: () => SessionId): CodeModeTool[] {
	const change = async (asked: PlanChange, context: Parameters<typeof chord>[1]) =>
		answered(
			await chord(
				// The session's own worker always has Edit (`server.ts`).
				async (ctx) => (await ctx.get(SessionPlan, { session: session() })).change!(asked, ctx),
				context,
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
			execute: async (_args, _api, context) =>
				answered(
					await chord(async (ctx) => (await ctx.get(SessionPlan, { session: session() })).plan.value, context),
				),
		});
	const write = (tool: "write" | "set", description: string) =>
		defineTool({
			name: planTool(tool),
			description,
			parameters: obj(WRITE),
			structuredOutputSchema: Plan,
			scope: "main",
			execute: async (args, _api, context) => change({ kind: "write", ...args }, context),
		});
	return [
		read("read", "Reads this session's plan as it is now: its Markdown, and its explanation and steps as data."),
		read("get", "The same as `read`."),
		defineTool({
			name: planTool("patch"),
			description:
				"Changes single steps of the plan by `patches`, all or none, the rest kept: `add` a `step` (at the end; or " +
				"`position` start or end, or `before` or `after` a step), `update` a step's `step` text or `status`, or " +
				"`remove` one. Name a step by `index` (from 1, counted before the call) or by `match`, text only it has.",
			parameters: obj(PATCH),
			structuredOutputSchema: Plan,
			scope: "main",
			execute: async (args, _api, context) => change({ kind: "patch", ...args }, context),
		}),
		defineTool({
			name: planTool("update"),
			description:
				"Replaces the whole plan with an `explanation`, if any, and the steps in `plan`. Only its heading stays.",
			parameters: obj(UPDATE),
			structuredOutputSchema: Plan,
			scope: "main",
			execute: async (args, _api, context) => change({ kind: "update", ...args }, context),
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
			execute: async (args, _api, context) => change({ kind: "edit", ...args }, context),
		}),
		write(
			"write",
			"Writes the whole plan as Markdown: steps are task list lines (`- [ ] pending`, `- [-] in progress`, " +
				"`- [x] completed`), any other text is kept as notes.",
		),
		write("set", "The same as `write`."),
	];
}
