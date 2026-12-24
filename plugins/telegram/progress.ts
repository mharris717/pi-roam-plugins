// What a linked chat shows while its session's agent works. A private chat shows the answer as it is written, as
// Telegram's own draft with a Stop button; a group, or a Bot API server that knows no drafts, shows "typing…". Nothing
// here is kept: the finished answer goes out by `outbound.ts`, and a progress that can't be shown costs nothing else.

import {
	type Context,
	type Ctx,
	type PiRoamPrincipal,
	reportError,
	sleep,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type BotApi, type Place, TelegramError } from "./bot-api.ts";
import { chunksOf, htmlOf } from "./format.ts";
import { type Bridge, linkName } from "./own.ts";
import { accessOf, newestEntry } from "./session.ts";
import { hears, type LinkKey, type LinkRow } from "./store.ts";
import { AskerSearch, Askers, answerOf, type Entry, type EntryId, readingOf } from "./transcript.ts";

/** How often a draft follows the answer, how long one stands unchanged (Telegram takes it away after 30 s). */
const DRAFT_MS = 1_500;
const DRAFT_STANDS_MS = 20_000;

/** How many entries one look at the transcript takes. */
const PAGE = 100;

/** How often "typing…" is said again: Telegram shows it for five seconds. */
const TYPING_MS = 4_500;

export type Shown = {
	readonly bridge: Bridge;
	readonly key: LinkKey;
	readonly session: LinkRow["session"];
	readonly api: BotApi;
	readonly conversation: ConversationKey;
};

/** A progress going on: `stop` ends it, and resolves once nothing more of it goes out. */
export type Progress = { readonly stop: () => Promise<void> };

/** Shows in link `key`'s chat that the agent works, until it is stopped. */
export function showProgress(shown: Shown, ctx: Context): Progress {
	const { context, cancel } = withCancel(ctx);
	const { bridge, key } = shown;
	const done = bridge.host
		.root(async (root) => {
			if (!(await awaited(shown, root))) return;
			await (key.chat > 0 ? drafting(shown, root) : typing(shown, root));
		}, context)
		.catch((error: unknown) => {
			if (context.abortSignal?.aborted !== true) reportError(`telegram: ${key.bot}: progress`, error, context);
		})
		.finally(() => bridge.drafts.delete(linkName(key)));
	return {
		stop: async () => {
			cancel();
			await done;
		},
	};
}

/** Whether the chat may see what the agent writes now: linked still, its person allowed, its linker let in. */
async function maySee({ bridge, key, session }: Shown, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const { store, things } = bridge;
	const link = await store.linkAt(key, ctx);
	if (link?.session !== session) return false;
	const row = await store.bot({ bot: key.bot }, ctx);
	if (row === null || !hears(row, key.chat)) return false;
	const access = await accessOf(things, session, link.by, ctx);
	return access.kind === "in" && access.ticks.includes("read");
}

/** Resolves once the answer being written is for this chat, which a message steering the run may make it. */
async function awaited(shown: Shown, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const { key, session, conversation } = shown;
	const feed = await ctx.get(AgentConversation, { session, conversation });
	try {
		// The server has every tick there.
		const read = readingOf(feed)!;
		const link = await shown.bridge.store.linkAt(key, ctx);
		const search = new AskerSearch(read, link?.overs ?? []);
		let cursor = await newestEntry(session, conversation, ctx);
		let askers = await search.at(cursor, ctx);
		while (await maySee(shown, ctx)) {
			const { items, more } = await read.entries(
				{ minEntry: (cursor + 1) as EntryId, order: "ascending", limit: PAGE },
				ctx,
			);
			for (const entry of items as readonly Entry[]) {
				cursor = Math.max(cursor, entry.id);
				if (answerOf(entry) === undefined) await search.takeIn(askers, entry, ctx);
				else askers = new Askers();
			}
			if (more && items.length > 0) continue;
			if (askers.waiting && askers.include(key)) return true;
			// A run may be seen before what it was asked is.
			await sleep(askers.waiting ? TYPING_MS : DRAFT_MS, ctx);
		}
		return false;
	} finally {
		feed.release();
	}
}

async function typing(shown: Shown, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { api, key } = shown;
	while (await maySee(shown, ctx)) {
		let wait = TYPING_MS;
		try {
			await api.sendTyping(key, ctx.abortSignal);
		} catch (error) {
			wait = Math.max(wait, waitOf(error));
		}
		await sleep(wait, ctx);
	}
}

async function drafting(shown: Shown, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { bridge, api, key, session, conversation } = shown;
	const draft = Math.floor(Math.random() * 0x7fff_fffe) + 1;
	bridge.drafts.set(linkName(key), draft);
	const feed = await ctx.get(AgentConversation, { session, conversation });
	// The server has every tick there.
	const view = await readingOf(feed)!.view.watch(ctx);
	try {
		// The value is looked at when a draft is due: tokens come far faster.
		view.start(async () => undefined);
		let last: { readonly text: string; readonly at: number } | undefined;
		while (await maySee(shown, ctx)) {
			let wait = DRAFT_MS;
			const text = writtenOf(view.value);
			if (last === undefined || text !== last.text || performance.now() - last.at > DRAFT_STANDS_MS) {
				try {
					await sendDraft(api, key, draft, text, ctx);
					last = { text, at: performance.now() };
				} catch (error) {
					if (!(error instanceof TelegramError)) throw error;
					// No drafts there: an older Bot API server, or a chat that takes none.
					if (!error.passing) {
						bridge.drafts.delete(linkName(key));
						return await typing(shown, ctx);
					}
					wait = Math.max(wait, waitOf(error));
				}
			}
			await sleep(wait, ctx);
		}
	} finally {
		await view.stop();
		feed.release();
	}
}

/** Shows `text`, the end of it when it is longer than a message; markup cut in the middle goes as it was written. */
async function sendDraft(api: BotApi, to: Place, draft: number, text: string, ctx: Context): Promise<void> {
	const chunk = chunksOf(text).at(-1) ?? "";
	try {
		await api.sendDraft(to, draft, htmlOf(chunk), true, ctx.abortSignal);
	} catch (error) {
		if (!(error instanceof TelegramError) || !/can't parse|too long/i.test(error.message)) throw error;
		await api.sendDraft(to, draft, chunk, false, ctx.abortSignal);
	}
}

/** The words of the answer being written, in a conversation's view; none yet: empty. */
function writtenOf(view: unknown): string {
	const docs = (view as { readonly docs?: Readonly<Record<string, unknown>> } | null | undefined)?.docs;
	const live = docs?.["pi.live"] as
		| { readonly generation?: { readonly message?: { readonly content?: unknown } } }
		| undefined;
	const content = live?.generation?.message?.content;
	if (!Array.isArray(content)) return "";
	return (content as readonly { readonly type: string; readonly text?: string }[])
		.map(({ type, text }) => (type === "text" ? (text ?? "") : ""))
		.join("")
		.trim();
}

/** How long a refused call asks to wait. */
function waitOf(error: unknown): number {
	return error instanceof TelegramError ? (error.retryAfter ?? 0) * 1000 : 0;
}
