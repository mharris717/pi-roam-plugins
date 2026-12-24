// How the agent follows the plan: a hidden message of its own in the conversation, written right before a request when
// the plan it shows last differs, so everything before it stays as the provider cached it. Not a prompt section: on a
// model that takes no system message mid-conversation (most), a changed section rewrites the first message.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	type ContextView,
	contentText,
	GenerationTask,
	type Harness,
	type HookApi,
	hook,
} from "@earendil-works/pi-roam/v1/worker";
import type { Plan } from "./contract.ts";
import { PlanTold } from "./plan-entry.ts";
import type { PlanSeen } from "./plan-seen.ts";
import { buildPlanSubmissionPrompt, SUBMISSION } from "./submission.ts";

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
					"This session's plan now ([ ] pending, [-] in progress, [x] completed). People here see and change it too: keep " +
						"their changes, and don't bring back a step they removed.",
					"",
					inside(cut ? markdown.slice(0, SHOWN_MAX) : markdown.trimEnd()),
					...(cut ? [`[Cut here, at revision ${revision}: the plan tools' read gives all of it.]`] : []),
				];
	return ["<plan>", ...said, "</plan>"].join("\n");
}

/**
 * Whether the plan the model sees last in `view` is `plan`, told as `text`. A message handing it the plan (Continue) that
 * waited while the agent worked holds an earlier one, which must not be the last word. None: also once compacted or
 * reset away.
 */
function isTold({ entries, contributions }: ContextView, { markdown }: Pick<Plan, "markdown">, text: string): boolean {
	for (let index = entries.length - 1; index >= 0; index--) {
		const message = contributions[index]![0];
		if (message?.role !== "user") continue;
		const said = contentText(message.content);
		if (entries[index]!.kind === PlanTold.kind) return said === text;
		if (said.includes(SUBMISSION) && !said.includes(buildPlanSubmissionPrompt(markdown))) return false;
	}
	return false;
}

/**
 * Whether Dream wrote to the conversation: the one request of a session it made, whose agent has no tools and answers in
 * a form Dream reads. A plan after it would be the last word there, and nobody could follow it.
 */
const isDream = ({ entries }: ContextView): boolean =>
	entries.some((entry) => {
		const author = inputAuthor(entry);
		return author?.kind === "plugin" && author.plugin === "rcarmo.dream";
	});

export type PlanSource = {
	/** The session's harness, once open. */
	readonly harness: () => Harness | undefined;
	/** The session's plan, at revision `from` or later; `undefined` while it can't be read. */
	readonly plan: (from: number, context: Context) => Promise<Pick<Plan, "markdown" | "revision"> | undefined>;
	/** Whether the agent asking may read the plan. */
	readonly reads: (api: HookApi, context: Context) => Promise<boolean>;
	/** Learns which plan the agent sees. */
	readonly seen: PlanSeen;
};

/** `context`, ended after `LOADING_MS`. */
export const whileLoading = (context: Context) => withAbortSignal(AbortSignal.timeout(LOADING_MS), context);

/** Before a request: appends the plan's message to the conversation, and to the request, when its text changed. */
export const planHook = ({ harness, plan, reads, seen }: PlanSource) =>
	hook(GenerationTask, {
		beforeRequest: async ({ messages }, api, context) => {
			const durable = harness();
			if (durable === undefined) return undefined;
			if (!(await reads(api, context))) {
				seen.saw(api.conversationId, undefined);
				return undefined;
			}
			const now = await plan(seen.last(api.conversationId), context);
			const conversation = await durable.conversation(api.conversationId, context);
			if (now === undefined || conversation === undefined) return undefined;
			const view = await conversation.context(context);
			if (isDream(view)) return undefined;
			const text = planText(now);
			seen.saw(api.conversationId, now.revision);
			if (isTold(view, now, text)) return undefined;
			const message = { role: "user" as const, content: text, timestamp: api.now() };
			await durable.commit(
				(tx) => tx.appendEntry(PlanTold, api.conversationId, { data: null, model: [message] }),
				context,
			);
			return { messages: [...messages, message] };
		},
	});
