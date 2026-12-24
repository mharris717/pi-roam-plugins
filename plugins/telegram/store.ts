// The Telegram store: one row per bot and one per linked chat or topic. Server code of this plugin only: it checks no
// caller. It never holds a token, only the vault's reference to it (`secret`). A write about a bot or a link that is
// gone writes nothing, so a poll or a delivery that ends late can't bring one back.

import {
	arr,
	bool,
	EpochMs,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	Allowed,
	BotProblem,
	LinkProblem,
	MAX_ALLOWED,
	MAX_LINKS,
	MAX_REFUSED,
	MAX_SEEN,
	Refused,
	SeenChat,
	TelegramBotId,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { telegramPlugin } from "./plugin.ts";

const BOT_COLUMNS = {
	bot: TelegramBotId,
	/** The place the bot was made in, or last given a token or switched from: archived, the bot rests. */
	home: WorkspaceId,
	/** The vault's reference to the token; `""`: none. */
	secret: str(),
	/** The bot's own Telegram id and @username, as `getMe` answered for the token; 0 and `""`: none yet. */
	botId: int(),
	username: str(),
	enabled: bool(),
	/** The next update to ask Telegram for: every one before it was handled. */
	offset: int(),
	/** Whether Telegram answered the last poll. */
	listening: bool(),
};

/** A bot's row. */
export const BotRow = obj({
	...BOT_COLUMNS,
	problem: union([BotProblem, nul()]),
	allowed: arr(Allowed),
	refused: arr(Refused),
	seen: arr(SeenChat),
});
export type BotRow = Static<typeof BotRow>;

const LINK_COLUMNS = {
	bot: TelegramBotId,
	chat: int(),
	topic: int(),
	title: str(),
	session: SessionId,
	/** Who linked it: the bridge writes and reads in the session only while they may. */
	by: PersonId,
	/** Up to where the session's answers were sent: the conversation, its entry and when it was last active. */
	conversation: str<ConversationKey>(),
	entry: int(),
	at: EpochMs,
};

/** A linked chat's or topic's row; `overs`: the entries after which runs failed or were stopped, the newest ones. */
export const LinkRow = obj({ ...LINK_COLUMNS, overs: arr(int()), problem: union([LinkProblem, nul()]) });
export type LinkRow = Static<typeof LinkRow>;

/**
 * Whether chat `chat` gets what `row`'s bot has to say: a person while they are allowed; a linked group, which its
 * linker chose, while anyone is.
 */
export function hears({ allowed }: BotRow, chat: number): boolean {
	return chat < 0 ? allowed.length > 0 : allowed.some(({ id }) => id === chat);
}

const BotKey = { bot: TelegramBotId };
const LinkKey = { bot: TelegramBotId, chat: int(), topic: int() };
export type LinkKey = { readonly bot: TelegramBotId; readonly chat: number; readonly topic: number };

/** Every bot and link, their named queries and every write. */
export const TelegramStore = telegramPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		bots: queries(BotRow, { one: obj(BotKey), all: obj({}) }),
		links: queries(LinkRow, { ofBot: obj(BotKey), all: obj({}) }),
		/** Bot `bot`'s row now; `null`: gone. */
		bot: method(obj(BotKey), union([BotRow, nul()])),
		/** The link of a chat or topic now; `null`: none. */
		linkAt: method(obj(LinkKey), union([LinkRow, nul()])),
		/** Adds a bot without a token, switched on. */
		add: method(obj({ ...BotKey, home: WorkspaceId })),
		/** Removes a bot and its links. Safe to repeat. */
		remove: method(obj(BotKey)),
		/**
		 * Keeps a token's reference and whose it is; another bot's token starts its updates anew. Answers the reference it
		 * replaces (`""`: none).
		 */
		setSecret: method(obj({ ...BotKey, home: WorkspaceId, secret: str(), botId: int(), username: str() }), str()),
		setEnabled: method(obj({ ...BotKey, home: WorkspaceId, enabled: bool() })),
		/** Records how the last poll went; the same as before writes nothing. */
		setPolled: method(obj({ ...BotKey, listening: bool(), problem: union([BotProblem, nul()]) })),
		setOffset: method(obj({ ...BotKey, offset: int() })),
		/** Lists an id (again: its new label), and takes it off the refused ones. */
		allow: method(obj({ ...BotKey, allowed: Allowed })),
		/** Takes an id off the list, and its unlinked chats with it. */
		disallow: method(obj({ ...BotKey, id: int() })),
		/** Puts a refused sender first among the newest `MAX_REFUSED`. */
		refuse: method(obj({ ...BotKey, refused: Refused })),
		clearRefused: method(obj(BotKey)),
		/** Puts an unlinked chat first among the newest `MAX_SEEN`. */
		see: method(obj({ ...BotKey, chat: SeenChat })),
		/** Links a chat or topic (again: to another session) and takes it off the unlinked ones. */
		link: method(LinkRow),
		/** Takes a link away, and puts its chat among the unlinked ones. */
		unlink: method(obj(LinkKey)),
		/**
		 * Moves a link's cursor, unless the link names another session by now; clears its problem with `ok`. `over`: a run
		 * failed or was stopped after that entry.
		 */
		advance: method(
			obj({
				...LinkKey,
				session: SessionId,
				conversation: ConversationKey,
				entry: int(),
				at: EpochMs,
				over: opt(int()),
				ok: opt(bool()),
			}),
		),
		setLinkProblem: method(obj({ ...LinkKey, problem: union([LinkProblem, nul()]) })),
		/** A group became a supergroup: its links, its place on the list and its unlinked chats follow its new id. */
		migrate: method(obj({ ...BotKey, from: int(), to: int() })),
		/** Removes every link to a session. Safe to repeat. */
		forgetSession: method(obj({ session: SessionId })),
	},
});

const Bots = telegramPlugin.table("bots", {
	version: 1,
	columns: {
		...BOT_COLUMNS,
		problem: opt(str<BotProblem>()),
		allowed: json(arr(Allowed), { version: 1 }),
		refused: json(arr(Refused), { version: 1 }),
		seen: json(arr(SeenChat), { version: 1 }),
	},
	key: ["bot"],
});

/** Index `by_session`: what a removed session takes with it. */
export const LinksV1 = telegramPlugin.table("links", {
	version: 1,
	columns: { ...LINK_COLUMNS, problem: opt(str<LinkProblem>()) },
	key: ["bot", "chat", "topic"],
	indexes: { by_session: ["session"] },
});

/** Version 2: the entry after which a run last failed or was stopped. */
export const LinksV2 = evolveTable(LinksV1, (t) => t.add("over", int({ default: 0 })));

/** Version 3: more than the last one of them. A row without them has its `over` alone, which nothing writes any more. */
const Links = evolveTable(LinksV2, (t) => t.add("overs", opt(json(arr(int()), { version: 1 }))));

/** The most ends of runs a link keeps. */
const MAX_OVERS = 200;

/** Serves `TelegramStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TelegramStore, (_params, self) => {
		const bots = self.table(Bots);
		const links = self.table(Links);
		const botOf = ({ problem, ...row }: Omit<BotRow, "problem"> & { problem?: BotProblem | undefined }): BotRow => ({
			...row,
			problem: problem ?? null,
		});
		const linkOf = ({
			problem,
			over,
			overs = over === 0 ? [] : [over],
			...row
		}: Omit<LinkRow, "problem" | "overs"> & {
			problem?: LinkProblem | undefined;
			over: number;
			overs?: readonly number[] | undefined;
		}): LinkRow => ({
			...row,
			overs: [...overs],
			problem: problem ?? null,
		});
		return {
			bots: self.queries(
				bots,
				{ map: botOf },
				{
					one: ({ bot }: { bot: TelegramBotId }) => query(Bots).where((b) => eq(b.bot, bot)),
					// The key: a Pi has a few bots.
					all: (_args: Record<never, never>) => query(Bots),
				},
			),
			links: self.queries(
				links,
				{ map: linkOf },
				{
					ofBot: ({ bot }: { bot: TelegramBotId }) => query(Links).where((l) => eq(l.bot, bot)),
					all: (_args: Record<never, never>) => query(Links),
				},
			),
			bot: ({ bot }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					return row === undefined ? null : botOf(row);
				}, ctx),
			linkAt: (key, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(links, key);
					return row === undefined ? null : linkOf(row);
				}, ctx),
			add: ({ bot, home }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(bots, { bot })) !== undefined) return null;
					tx.put(bots, {
						bot,
						home,
						secret: "",
						botId: 0,
						username: "",
						enabled: true,
						offset: 0,
						listening: false,
						allowed: [],
						refused: [],
						seen: [],
					});
					return null;
				}, ctx),
			remove: ({ bot }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(bots, { bot });
					tx.deleteWhere(links, (l) => eq(l.bot, bot));
					return null;
				}, ctx),
			setSecret: ({ bot, home, secret, botId, username }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					if (row === undefined) return secret;
					tx.update(
						bots,
						{ bot },
						{
							home,
							secret,
							botId,
							username,
							listening: false,
							problem: undefined,
							offset: secret === "" || botId === row.botId ? row.offset : 0,
						},
					);
					return row.secret;
				}, ctx),
			setEnabled: ({ bot, home, enabled }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(bots, { bot })) !== undefined)
						tx.update(bots, { bot }, { home, enabled, listening: false, problem: undefined });
					return null;
				}, ctx),
			setPolled: ({ bot, listening, problem }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					if (row === undefined || !row.enabled || row.secret === "") return null;
					if (row.listening === listening && (row.problem ?? null) === problem) return null;
					tx.update(bots, { bot }, { listening, problem: problem ?? undefined });
					return null;
				}, ctx),
			setOffset: ({ bot, offset }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(bots, { bot })) !== undefined) tx.update(bots, { bot }, { offset });
					return null;
				}, ctx),
			allow: ({ bot, allowed }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					if (row === undefined) return null;
					const known = row.allowed.some(({ id }) => id === allowed.id);
					if (!known && row.allowed.length >= MAX_ALLOWED) {
						throw invalid("args", `telegram: at most ${MAX_ALLOWED} allowed ids`, {
							message: messages.message("tooManyAllowed", MAX_ALLOWED),
						});
					}
					tx.update(
						bots,
						{ bot },
						{
							allowed: known
								? row.allowed.map((one) => (one.id === allowed.id ? allowed : one))
								: [...row.allowed, allowed],
							refused: row.refused.filter(({ id }) => id !== allowed.id),
						},
					);
					return null;
				}, ctx),
			disallow: ({ bot, id }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					if (row === undefined) return null;
					tx.update(
						bots,
						{ bot },
						{
							allowed: row.allowed.filter((one) => one.id !== id),
							seen: row.seen.filter(({ chat }) => chat !== id),
						},
					);
					return null;
				}, ctx),
			refuse: ({ bot, refused }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					if (row === undefined) return null;
					// A stranger writing on and on costs one write a minute.
					if (row.refused.some(({ id, at }) => id === refused.id && refused.at - at < 60_000)) return null;
					tx.update(
						bots,
						{ bot },
						{
							refused: [refused, ...row.refused.filter(({ id }) => id !== refused.id)].slice(0, MAX_REFUSED),
						},
					);
					return null;
				}, ctx),
			clearRefused: ({ bot }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(bots, { bot })) !== undefined) tx.update(bots, { bot }, { refused: [] });
					return null;
				}, ctx),
			see: ({ bot, chat }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					const same = (one: SeenChat) => one.chat === chat.chat && one.topic === chat.topic;
					if (
						row === undefined ||
						(row.seen[0] !== undefined &&
							same(row.seen[0]) &&
							row.seen[0].title === chat.title &&
							row.seen[0].forum === chat.forum)
					)
						return null;
					tx.update(
						bots,
						{ bot },
						{
							seen: [chat, ...row.seen.filter((one) => !same(one))].slice(0, MAX_SEEN),
						},
					);
					return null;
				}, ctx),
			link: ({ problem, ...row }, ctx) =>
				self.tx(async (tx) => {
					const { bot, chat, topic } = row;
					const owner = await tx.get(bots, { bot });
					if (owner === undefined) return null;
					const linked = await tx.page(
						links,
						query(Links).where((l) => eq(l.bot, bot)),
						MAX_LINKS,
					);
					if (linked.items.length >= MAX_LINKS && (await tx.get(links, { bot, chat, topic })) === undefined) {
						throw invalid("args", `telegram: at most ${MAX_LINKS} links`, {
							message: messages.message("tooManyLinks", MAX_LINKS),
						});
					}
					tx.put(links, { ...row, over: 0, ...(problem === null ? {} : { problem }) });
					tx.update(
						bots,
						{ bot },
						{
							seen: owner.seen.filter((one) => one.chat !== chat || one.topic !== topic),
						},
					);
					return null;
				}, ctx),
			unlink: (key, ctx) =>
				self.tx(async (tx) => {
					const link = await tx.get(links, key);
					const owner = await tx.get(bots, { bot: key.bot });
					if (link === undefined || owner === undefined) return null;
					tx.delete(links, key);
					const { chat, topic, title } = link;
					// It can be linked again at once, unless its person may not write any more. Its next message says whether a
					// group has topics.
					if (chat < 0 || owner.allowed.some(({ id }) => id === chat))
						tx.update(
							bots,
							{ bot: key.bot },
							{ seen: [{ chat, topic, title, forum: topic !== 0 }, ...owner.seen].slice(0, MAX_SEEN) },
						);
					return null;
				}, ctx),
			advance: ({ bot, chat, topic, session, conversation, entry, at, over, ok }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(links, { bot, chat, topic });
					if (row?.session !== session) return null;
					tx.update(
						links,
						{ bot, chat, topic },
						{
							conversation,
							entry,
							at,
							...(over === undefined ? {} : { overs: [...linkOf(row).overs, over].slice(-MAX_OVERS) }),
							...(ok === true ? { problem: undefined } : {}),
						},
					);
					return null;
				}, ctx),
			setLinkProblem: ({ problem, ...key }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(links, key);
					if (row !== undefined && (row.problem ?? null) !== problem)
						tx.update(links, key, { problem: problem ?? undefined });
					return null;
				}, ctx),
			migrate: ({ bot, from, to }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(bots, { bot });
					if (row === undefined) return null;
					tx.update(
						bots,
						{ bot },
						{
							allowed: row.allowed
								.filter(({ id }) => id !== to)
								.map((one) => (one.id === from ? { ...one, id: to } : one)),
							seen: row.seen.map((one) => (one.chat === from ? { ...one, chat: to } : one)),
						},
					);
					const { items } = await tx.page(
						links,
						query(Links).where((l) => eq(l.bot, bot)),
						MAX_LINKS,
					);
					for (const link of items) {
						if (link.chat !== from) continue;
						tx.delete(links, { bot, chat: from, topic: link.topic });
						tx.put(links, { ...link, chat: to });
					}
					return null;
				}, ctx),
			forgetSession: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(links, (l) => eq(l.session, session));
					return null;
				}, ctx),
		};
	});
}
