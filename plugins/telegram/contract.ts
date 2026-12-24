// The Telegram bot kind (`rcarmo.telegram.bot`): one bot of BotFather's, the Telegram users and chats it listens to,
// and which chat or forum topic talks to which session. Read (people, Editor) shows all of it but the token, which no
// member ever answers; Edit (people, Admin) changes it. Agents get no tick: no session can widen who may write to it.

import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { telegramPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** How many users and chats one bot lists as allowed, and how many chats and topics it links. */
export const MAX_ALLOWED = 200;
export const MAX_LINKS = 200;
/** How many refused senders and unlinked chats the settings offer, newest first. */
export const MAX_REFUSED = 20;
export const MAX_SEEN = 20;

/** The longest label or title kept of a Telegram user, chat or topic. */
export const MAX_LABEL = 200;

/** A Telegram user's or chat's id: users positive, groups and channels negative, at most 52 bits. */
export const TelegramId = int({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });

/** A forum topic's id in its group; 0: the chat itself (a private chat, a plain group, a forum's General topic). */
export const TopicId = int({ min: 0, max: Number.MAX_SAFE_INTEGER });

/** A user or a chat the bot listens to: a group's id lets in everyone who can write there. */
export const Allowed = obj({ id: TelegramId, label: str({ max: MAX_LABEL }) });
export type Allowed = Static<typeof Allowed>;

/** A sender the bot refused: who, the chat they wrote in, and when they last did. */
export const Refused = obj({
	id: TelegramId,
	label: str({ max: MAX_LABEL }),
	chat: str({ max: MAX_LABEL }),
	at: EpochMs,
});
export type Refused = Static<typeof Refused>;

/** A chat or topic an allowed sender wrote in that no session is linked to; `forum`: a group with topics. */
export const SeenChat = obj({ chat: TelegramId, topic: TopicId, title: str({ max: MAX_LABEL }), forum: bool() });
export type SeenChat = Static<typeof SeenChat>;

/** What last went wrong with a bot's polling (`BOT_PROBLEMS`) or with a link (`LINK_PROBLEMS`). */
export const BOT_PROBLEMS = ["unauthorized", "conflict", "network", "token-lost", "archived", "failed"] as const;
export const LINK_PROBLEMS = ["chat-refused", "no-access", "session-unavailable", "failed"] as const;
export const BotProblem = oneOf(...BOT_PROBLEMS);
export type BotProblem = Static<typeof BotProblem>;
export const LinkProblem = oneOf(...LINK_PROBLEMS);
export type LinkProblem = Static<typeof LinkProblem>;

/** A chat or topic linked to a session. */
export const Link = obj({
	chat: TelegramId,
	topic: TopicId,
	title: str({ max: MAX_LABEL }),
	session: SessionId,
	problem: union([LinkProblem, nul()]),
});
export type Link = Static<typeof Link>;

/**
 * How a bot stands: `new` has no token, `off` is switched off, `connecting` hasn't heard from Telegram yet, `listening`
 * polls it, `failing` says why in `problem` (it goes on trying unless the token itself was refused).
 */
export const BotStatus = obj({
	state: oneOf("new", "off", "connecting", "listening", "failing"),
	/** The bot's @username, once Telegram took its token. */
	username: union([str({ max: MAX_LABEL }), nul()]),
	enabled: bool(),
	problem: union([BotProblem, nul()]),
});
export type BotStatus = Static<typeof BotStatus>;

const ChatRef = { chat: TelegramId, topic: TopicId };

/** A Telegram bot: see the file's head. */
export const TelegramBot = telegramPlugin.thing("bot", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {
		status: BotStatus,
		allowed: arr(Allowed),
		refused: arr(Refused),
		links: arr(Link),
		seen: arr(SeenChat),
	},
	methods: {
		/** Checks the token with Telegram, keeps it in Pi's vault in place of the last one and starts listening. */
		setToken: method(obj({ token: str({ min: 1, max: 200 }) })),
		/** Forgets the token: the bot stops until it gets another. */
		clearToken: method(),
		/** Starts or stops listening; the token, the allowed ids and the links stay. */
		setEnabled: method(obj({ enabled: bool() })),
		/** Lets a user or a chat write to the linked sessions. */
		allow: method(Allowed),
		/** Takes a user or a chat off the list: from then on nothing of theirs is read. */
		disallow: method(obj({ id: TelegramId })),
		/** Forgets the refused senders listed. */
		clearRefused: method(),
		/**
		 * Links a chat or topic to a session the caller may send to; `newTopic` makes a forum topic named after the
		 * session for it.
		 */
		link: method(obj({ ...ChatRef, title: str({ min: 1, max: MAX_LABEL }), session: SessionId, newTopic: bool() })),
		/** Unlinks a chat or topic. */
		unlink: method(obj(ChatRef)),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			for: "people",
			gives: ["status", "allowed", "refused", "links", "seen"],
			atLeast: editor,
		},
		// No `atLeast`: an Admin's.
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "setToken", "clearToken", "setEnabled", "allow", "disallow", "clearRefused", "link", "unlink"],
		},
	},
	input: obj({}),
});

/** A Telegram bot's id. */
export type TelegramBotId = IdOf<typeof TelegramBot>;
export const TelegramBotId = str<TelegramBotId>();
