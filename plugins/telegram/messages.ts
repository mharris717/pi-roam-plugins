// Every text people read of `rcarmo.telegram` in Pi Roam (sentence case per Pi Roam `docs/names.md`). What the bot
// itself says in Telegram is in `replies.ts`.

import { telegramPlugin } from "./plugin.ts";

export const messages = telegramPlugin.messages({
	en: {
		kindTitle: "Telegram bot",
		tickRead: "Read",
		tickEdit: "Edit",

		stateLabel: "State",
		stateNew: "Needs a token",
		stateOff: "Off",
		stateConnecting: "Connecting",
		stateListening: "Listening",
		stateFailing: "Not listening",
		botLabel: "Bot",
		enableLabel: "Listen for messages",
		enableNote: "Off, nothing is read from Telegram and nothing is sent to it.",

		tokenHeading: "Token",
		tokenNote:
			"Make a bot with @BotFather in Telegram and paste its token. It is kept in Pi's vault, never shown again.",
		tokenLabel: "Bot token",
		tokenPlaceholder: "123456789:AA…",
		tokenSave: "Connect",
		tokenReplace: "Replace token",
		tokenRemove: "Remove token",
		tokenRemoveConfirm: "Remove it",
		tokenSaved: "Saved in Pi's vault",
		cancel: "Cancel",

		allowedHeading: "Who may write",
		allowedNote:
			"Only these Telegram ids are heard. Everyone else is ignored without an answer. A group's id lets in everyone who can write in that group.",
		allowedNone: "Nobody yet: the bot ignores every message.",
		allowedGroup: (id: string) => `Everyone in this group · ${id}`,
		allowAction: "Allow a Telegram id",
		allowId: "Telegram id",
		allowLabel: "Name",
		allowLabelPlaceholder: "Optional",
		allowSave: "Allow",
		badId: "A Telegram id is a whole number. A group's starts with a minus sign.",
		removeAllowed: (label: string) => `Remove ${label}`,
		remove: "Remove",

		refusedHeading: "Refused lately",
		refusedNote: "They wrote to the bot and got no answer. Allow only someone you know.",
		refusedIn: (id: string, chat: string) => (chat === "" ? id : `${id} · in ${chat}`),
		allowRefused: (label: string) => `Allow ${label}`,
		allow: "Allow",
		clearRefused: "Clear this list",

		linksHeading: "Linked chats",
		linksNote:
			"What an allowed person writes in a linked chat or topic goes to its session, and the answer comes back there. What is asked in Pi Roam is answered in every linked chat, and everyone in a linked group reads it until you unlink the group.",
		linksNone: "No chat is linked yet. Write to the bot from an allowed account, and the chat shows up here.",
		unlink: "Unlink",
		unlinkChat: (title: string) => `Unlink ${title}`,
		sessionUnknown: "A session you can't see",

		seenHeading: "Chats to link",
		linkChat: (title: string) => `Link ${title} to a session`,
		link: "Link",
		linkTitle: "Link to a session",
		linkSearch: "Filter sessions",
		linkNoSessions: "You have no session you may send to.",
		linkNoMatch: "No session matches.",
		linkNewTopic: "In a new topic",
		linkNewTopicNote: "Makes a topic named after the session. The bot must be a group admin who may manage topics.",

		problemUnauthorized: "Telegram refused the token. Get a new one from @BotFather.",
		problemConflict:
			"Something else reads this bot's messages: another program is polling it or it has a webhook. Stop that, or use a bot of its own.",
		problemNetwork: "Telegram can't be reached. Pi keeps trying.",
		problemTokenLost: "The saved token can't be read on this Pi. Paste it again.",
		problemArchived: "The bot's workspace is archived.",
		problemFailed: "Telegram answered with an error. Pi keeps trying.",
		linkChatRefused: "Telegram won't let the bot write here.",
		linkNotAllowed: "Nobody here may write, and no answers are sent.",
		linkNoAccess: "Whoever linked it may no longer use the session.",
		linkSessionUnavailable: "The session can't be reached. It may be archived.",
		linkFailed: "The last answer couldn't be sent.",

		badToken: "That doesn't look like a bot token. It is digits, a colon, then letters and digits.",
		tokenRefused: "Telegram refused this token.",
		telegramUnreachable: "Telegram can't be reached from this Pi.",
		noToken: "Give the bot a token first.",
		tooManyAllowed: (max: number) => `A bot takes at most ${max} ids.`,
		tooManyLinks: (max: number) => `A bot takes at most ${max} linked chats.`,
		notAllowedChat: "This chat isn't on the list of who may write.",
		mayNotSend: "You may not send to this session.",
		peopleOnly: "Only a person links a chat.",
		noTopic: "Telegram wouldn't make the topic. The bot must be a group admin who may manage topics.",
	},
});
