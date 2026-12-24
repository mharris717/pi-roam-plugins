// How the agent learns of its goal: a hidden message in the conversation, written right before a request when what the
// goal says has changed since the last one. Not a prompt section: on a model that takes no system message in the middle
// of a conversation (most), one that comes, changes or goes rewrites the first message, and everything the provider had
// cached is read, and counted against the goal's tokens, again.
import { type Context, withTicks } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type ContextView, GenerationTask, type Harness, hook } from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
import { type GoalId, type GoalKind, GoalTold } from "./contract.ts";
import { goalBrief, goalOver } from "./turn-text.ts";

/** What the agent was last told: which goal, whether it was active then, and the words. */
type Told = { readonly goal: GoalId; readonly active: boolean; readonly text: string };

/** What the model still sees of that in `view`; `undefined`: nothing, also once compacted or reset away. */
function toldIn({ entries, contributions }: ContextView): Told | undefined {
	const at = entries.findLastIndex((entry, index) => entry.kind === GoalTold.kind && contributions[index]!.length > 0);
	const message = contributions[at]?.[0];
	if (message?.role !== "user" || typeof message.content !== "string") return undefined;
	// Cast: only `goalHook` writes entries of this kind.
	const data = entries[at]!.data as { readonly goal: GoalId; readonly active: boolean };
	return { goal: data.goal, active: data.active, text: message.content };
}

/** What to tell the agent of `conversation` now that it was `told` that; `undefined`: nothing new. */
function news(
	goals: readonly HeldThing<typeof GoalKind>[],
	conversation: ConversationKey,
	told: Told | undefined,
): Told | undefined {
	for (const { thing, ref } of goals) {
		const view = withTicks(ref, "read")?.goal.value;
		if (view?.status !== "active" || view.conversation !== conversation) continue;
		const text = goalBrief(thing, view);
		return told?.active === true && told.text === text ? undefined : { goal: thing, active: true, text };
	}
	if (told === undefined) return undefined;
	const last = goals.find(({ thing }) => thing === told.goal);
	const view = last && withTicks(last.ref, "read")?.goal.value;
	// Held, but not here yet (a worker just started): the next request tells it.
	if (last !== undefined && view === undefined) return undefined;
	// Of a goal that waits, one change more is news: a Stop, after which it can't be completed.
	if (!told.active && view?.status !== "stopped") return undefined;
	const text = goalOver(told.goal, view?.status);
	return told.text === text ? undefined : { goal: told.goal, active: false, text };
}

/** What the hook reads: the session's harness, and the goals its agents hold, once known. */
export type GoalSource = {
	readonly harness: () => Harness | undefined;
	readonly goals: () => readonly HeldThing<typeof GoalKind>[] | undefined;
};

/** Before a request: appends what is new about the goal to the conversation, and to the request. */
export const goalHook = ({ harness, goals }: GoalSource) =>
	hook(GenerationTask, {
		beforeRequest: async ({ messages }, api, context: Context) => {
			const durable = harness();
			const held = goals();
			if (durable === undefined || held === undefined) return undefined;
			const conversation = await durable.conversation(api.conversationId, context);
			if (conversation === undefined) return undefined;
			const told = toldIn(await conversation.context(context));
			const now = news(held, conversationKey(api.conversationId), told);
			if (now === undefined) return undefined;
			const message = { role: "user" as const, content: now.text, timestamp: api.now() };
			await durable.commit(
				(tx) =>
					tx.appendEntry(GoalTold, api.conversationId, {
						data: { goal: now.goal, active: now.active },
						model: [message],
					}),
				context,
			);
			return { messages: [...messages, message] };
		},
	});
