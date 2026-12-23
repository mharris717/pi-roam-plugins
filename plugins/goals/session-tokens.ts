// How many tokens a session has used, from Durable's own count (`UsageDoc`), over all its conversations: branches and
// subagents too, so work handed to a subagent is not free.
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	type ConversationRecord,
	type Cursor,
	type Harness,
	LiveDoc,
	UsageDoc,
} from "@earendil-works/pi-roam/v1/worker";

const PAGE = 100;

type Counted = { readonly input: number; readonly output: number; readonly cacheWrite: number };

/**
 * The tokens models read for the first time and wrote. What a provider read from its cache is left out: every request
 * reads the whole conversation again, so it would count the same words once a step.
 */
function tokensOf(uses: Readonly<Record<string, Counted>> | undefined): number {
	return Object.values(uses ?? {}).reduce((sum, use) => sum + use.input + use.output + use.cacheWrite, 0);
}

/** A session's token count, and whether nothing works in `conversation` or for it. */
export type SessionReading = { readonly tokens: number; readonly quiet: boolean };

/** Reads the session: a subagent anywhere in it (a conversation a task owns) counts as working for `conversation`. */
export async function readSession(
	durable: Harness,
	conversation: ConversationId,
	context: Context,
): Promise<SessionReading> {
	const records: ConversationRecord[] = [];
	let cursor: Cursor | undefined;
	do {
		const page = await durable.commit((tx) => tx.scanConversations({}, PAGE, cursor), context);
		records.push(...page.items);
		cursor = page.next;
	} while (cursor !== undefined);
	let tokens = 0;
	let quiet = true;
	for (const { id, owner } of records) {
		const usage = await durable.snapshot(UsageDoc, id, context);
		tokens += tokensOf(usage?.models) + tokensOf(usage?.tools);
		if (id !== conversation && owner === undefined) continue;
		if ((await durable.snapshot(LiveDoc, id, context))?.run !== undefined) quiet = false;
	}
	return { tokens: Math.max(0, Math.round(tokens)), quiet };
}
