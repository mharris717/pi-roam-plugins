// How the agent follows the plan: a hidden message of its own in the conversation, written right before a request when
// the plan it shows last differs, so everything before it stays as the provider cached it. Not a prompt section: on a
// model that takes no system message mid-conversation (most), a changed section rewrites the first message.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type ContextView, GenerationTask, type Harness, type HookApi, hook } from "@earendil-works/pi-roam/v1/worker";
import type { Plan } from "./contract.ts";
import { PlanTold } from "./plan-entry.ts";

/** The most of a plan's Markdown the message carries, in characters. */
export const SHOWN_MAX = 8_000;

/** How long a request waits for a plan still on its way (a worker just started), before it goes without. */
const LOADING_MS = 5_000;

/** Keeps a plan's words inside the message's `<plan>` tag. */
const inside = (text: string): string => text.replace(/<(?=\/?plan\b)/gi, "&lt;");

/**
 * The message's text. It depends on the plan's Markdown alone, so an unchanged plan is the same text; one cut short
 * names its revision too, so a change past the cut is told as well. An empty plan is said, so the one before no longer
 * counts.
 */
export function planText({ markdown, revision }: Pick<Plan, "markdown" | "revision">): string {
	const cut = markdown.length > SHOWN_MAX;
	const said =
		markdown === ""
			? ["This session's plan is empty."]
			: [
					"This session's plan now, which people here see and may change ([ ] pending, [-] in progress, [x] completed):",
					"",
					inside(cut ? markdown.slice(0, SHOWN_MAX) : markdown.trimEnd()),
					...(cut ? [`[Cut here, at revision ${revision}: the plan tools' read gives all of it.]`] : []),
				];
	return ["<plan>", ...said, "</plan>"].join("\n");
}

/** The plan's text the model sees last in `view`; `undefined`: none, also once compacted or reset away. */
function shownIn({ entries, contributions }: ContextView): string | undefined {
	const at = entries.findLastIndex((entry, index) => entry.kind === PlanTold.kind && contributions[index]!.length > 0);
	const message = contributions[at]?.[0];
	return message?.role === "user" && typeof message.content === "string" ? message.content : undefined;
}

/** What the hook reads: the session's harness, its plan once live, and whether `api`'s agent may read it. */
export type PlanSource = {
	readonly harness: () => Harness | undefined;
	readonly plan: (context: Context) => Promise<Pick<Plan, "markdown" | "revision"> | undefined>;
	readonly reads: (api: HookApi, context: Context) => Promise<boolean>;
};

/** `context`, ended after `LOADING_MS`. */
export const whileLoading = (context: Context) => withAbortSignal(AbortSignal.timeout(LOADING_MS), context);

/** Before a request: appends the plan's message to the conversation, and to the request, when its text changed. */
export const planHook = ({ harness, plan, reads }: PlanSource) =>
	hook(GenerationTask, {
		beforeRequest: async ({ messages }, api, context) => {
			const durable = harness();
			if (durable === undefined || !(await reads(api, context))) return undefined;
			const now = await plan(context);
			const conversation = await durable.conversation(api.conversationId, context);
			if (now === undefined || conversation === undefined) return undefined;
			const text = planText(now);
			if (shownIn(await conversation.context(context)) === text) return undefined;
			const message = { role: "user" as const, content: text, timestamp: api.now() };
			await durable.commit(
				(tx) => tx.appendEntry(PlanTold, api.conversationId, { data: null, model: [message] }),
				context,
			);
			return { messages: [...messages, message] };
		},
	});
