// What the bridge does to a session, as the server, for the person who linked the chat: whether they may (asked of
// the session itself each time, never kept), an input, a Stop, and where its main conversation works.

import {
	type Ctx,
	callerKeyOf,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	type ThingId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionAccess, type Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { telegramPlugin } from "./plugin.ts";
import type { LinkKey } from "./store.ts";
import { FromChat } from "./transcript.ts";

/** What a person may do in a session now: its agent thing and their ticks on it, or why none. */
export type Access =
	| { readonly kind: "in"; readonly agentThing: ThingId; readonly ticks: readonly string[] }
	| { readonly kind: "no-access" | "session-unavailable" };

/** What `person` may do in `session` now. */
export async function accessOf(
	things: Reference<typeof Things>,
	session: SessionId,
	person: PersonId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Access> {
	const [line] = await things.archivedOf({ workspaces: [session] }, ctx);
	if (line === undefined || line.archived) return { kind: "session-unavailable" };
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	try {
		const answer = await until(access.answer, (value) => value !== undefined, ctx);
		return answer === null ? { kind: "no-access" } : { kind: "in", ...answer };
	} finally {
		access.release();
	}
}

/** Places `text` in `session`'s main conversation as `name`'s words through the bot; `id` is placed once. */
export async function said(
	session: SessionId,
	{
		text,
		name,
		id,
		from,
	}: { readonly text: string; readonly name: string; readonly id: string; readonly from: LinkKey },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const control = await ctx.get(SessionControl, { session });
	await control.send(
		{
			text,
			author: { kind: "plugin", plugin: telegramPlugin.name, name },
			entry: { kind: FromChat.kind, data: { bot: from.bot, chat: from.chat, topic: from.topic } },
			requestId: id,
			whenBusy: "steer",
		},
		ctx,
	);
}

/** Where `session`'s main conversation works: its own location, else the session's; `null`: on no machine. */
export async function locationOf(
	session: SessionId,
	agentThing: ThingId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Location | null> {
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: agentThing });
	try {
		const main = await until(agent.main, (value) => value !== undefined, ctx);
		const { rows } = await until(agent.conversations, (value) => value !== undefined, ctx);
		const own = rows.find(({ conversation }) => conversation === main)?.location ?? null;
		return own ?? (await until(agent.location, (value) => value !== undefined, ctx));
	} finally {
		agent.release();
	}
}

/** Where a session's transcript stands: its main conversation and that one's newest entry (0: none yet). */
export type Cursor = { readonly conversation: ConversationKey; readonly entry: number };

/** Where `session`'s main conversation stands now. */
export async function cursorOf(session: SessionId, agentThing: ThingId, ctx: Ctx<PiRoamPrincipal>): Promise<Cursor> {
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: agentThing });
	try {
		const conversation = (await until(agent.main, (value) => value !== null && value !== undefined, ctx))!;
		return { conversation, entry: await newestEntry(session, conversation, ctx) };
	} finally {
		agent.release();
	}
}

/** The newest entry's id in a conversation; 0: it has none. */
export async function newestEntry(
	session: SessionId,
	conversation: ConversationKey,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<number> {
	// The server has every tick there.
	const feed = await ctx.get(AgentConversation, { session, conversation });
	try {
		const { items } = await withTicks(feed, "read")!.entries({ order: "descending", limit: 1 }, ctx);
		return (items as readonly { readonly id: number }[])[0]?.id ?? 0;
	} finally {
		feed.release();
	}
}
