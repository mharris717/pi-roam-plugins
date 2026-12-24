// Telegram to Pi Roam: one bot's long poll, its updates handled one by one in order. Fail-closed: a message is read
// only when its sender's id, or its group's, is on the bot's list; any other leaves its sender's name among the refused
// ones and no trace in Telegram. An allowed message in a linked chat goes to that chat's session while whoever linked
// it may send there. An update counts as handled once its input was placed: a restart in between places it again, and
// the session takes an update's id once.

import { type Context, epochNow, PI_WORKSPACE, reportError, sleep, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	type BotApi,
	type DraftStopped,
	MAX_DOWNLOAD,
	type Place,
	type TelegramChat,
	TelegramError,
	type TelegramFile,
	type TelegramMessage,
	type TelegramUpdate,
} from "./bot-api.ts";
import { type BotProblem, MAX_LABEL, type TelegramBotId } from "./contract.ts";
import { received, safeName } from "./files.ts";
import { type Bridge, linkName } from "./own.ts";
import { replies } from "./replies.ts";
import { accessOf, locationOf, said } from "./session.ts";
import type { BotRow, LinkRow } from "./store.ts";

/** The waits after a failed poll: the first, doubling, the longest; and while the bot's workspace is archived. */
const RETRY_MS = 1_000;
const RETRY_MAX_MS = 60_000;
const RESTING_MS = 60_000;

/** An album's parts come one by one: how long to wait for more of them, and how often. */
const ALBUM_MS = 700;
const ALBUM_LOOKS = 5;

/** How much of a message answered to goes along with the answer. */
const MAX_QUOTE = 1_000;

/** How long a session may take to come up and take an input. */
const SESSION_MS = 120_000;

/** Polls Telegram for bot `bot` until the bot is gone or its token is refused; rejects once `ctx` is aborted. */
export async function listen(bridge: Bridge, bot: TelegramBotId, api: BotApi, ctx: Context): Promise<void> {
	const { store } = bridge;
	const signal = ctx.abortSignal;
	const tell = (problem: BotProblem | null) => store.setPolled({ bot, listening: problem === null, problem }, ctx);
	let failures = 0;
	// The first poll doesn't wait for a message: its answer says that the bot listens.
	let wait = false;
	for (;;) {
		signal?.throwIfAborted();
		const row = await store.bot({ bot }, ctx);
		if (row === null) return;
		if (await resting(bridge, row, ctx)) {
			await tell("archived");
			await sleep(RESTING_MS, ctx);
			continue;
		}
		let updates: readonly TelegramUpdate[];
		try {
			updates = await wholeAlbums(api, row.offset, await api.getUpdates(row.offset, wait, ctx.abortSignal), ctx);
		} catch (error) {
			signal?.throwIfAborted();
			failures++;
			const problem = problemOf(error);
			// Another poll of this Pi's own may still be ending: a first conflict says nothing.
			if (problem !== "conflict" || failures > 1) await tell(problem);
			if (problem === "unauthorized") return;
			const asked = error instanceof TelegramError ? (error.retryAfter ?? 0) * 1000 : 0;
			await sleep(Math.max(asked, Math.min(RETRY_MS * 2 ** (failures - 1), RETRY_MAX_MS)), ctx);
			continue;
		}
		if (!wait) await offerCommands(api, ctx);
		failures = 0;
		wait = true;
		await tell(null);
		const done = new Set<number>();
		for (const update of updates) {
			if (done.has(update.update_id)) continue;
			const { message, stopped_message_generation: stop } = update;
			const album = message?.media_group_id;
			// An album is one message, handled whole with its first part.
			const parts = album === undefined ? [update] : updates.filter((one) => one.message?.media_group_id === album);
			try {
				if (stop !== undefined) await draftStopped(bridge, bot, api, update.update_id, stop, ctx);
				else if (message !== undefined)
					await handled(
						bridge,
						bot,
						api,
						update.update_id,
						parts.map((part) => part.message!),
						ctx,
					);
			} catch (error) {
				signal?.throwIfAborted();
				// One message that can't be handled never holds up the ones after it.
				reportError(`telegram: ${bot}: update ${update.update_id}`, error, ctx);
			}
			for (const part of parts) done.add(part.update_id);
			// Past what was handled and no further: a restart brings the rest again.
			const next = updates.find((one) => !done.has(one.update_id))?.update_id ?? updates.at(-1)!.update_id + 1;
			await store.setOffset({ bot, offset: next }, ctx);
		}
	}
}

/** `updates` (those from `offset` on) with the rest of an album they end in, which may still be on its way. */
async function wholeAlbums(
	api: BotApi,
	offset: number,
	updates: readonly TelegramUpdate[],
	ctx: Context,
): Promise<readonly TelegramUpdate[]> {
	let all = updates;
	for (let looks = 0; looks < ALBUM_LOOKS && all.at(-1)?.message?.media_group_id !== undefined; looks++) {
		await sleep(ALBUM_MS, ctx);
		// Nothing is confirmed yet: the same updates come again, with any new ones.
		const again = await api.getUpdates(offset, false, ctx.abortSignal);
		if (again.length <= all.length) break;
		all = again;
	}
	return all;
}

/** Fills the bot's command menu; a bot without one works as well. */
async function offerCommands(api: BotApi, ctx: Context): Promise<void> {
	const commands = [
		{ command: "stop", description: replies.commandStop },
		{ command: "id", description: replies.commandId },
	];
	try {
		await api.setCommands(commands, ctx.abortSignal);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		reportError("telegram: the command menu wasn't set", error, ctx);
	}
}

/** Stops the run whose draft someone pressed Stop on: only in a private chat, whose id is its person's. */
async function draftStopped(
	bridge: Bridge,
	bot: TelegramBotId,
	api: BotApi,
	update: number,
	{ chat, message_thread_id: topic = 0, draft_id: draft }: DraftStopped,
	ctx: Context,
): Promise<void> {
	const { store } = bridge;
	const row = await store.bot({ bot }, ctx);
	if (row === null || chat.type !== "private" || !row.allowed.some(({ id }) => id === chat.id)) return;
	const place: Place = { chat: chat.id, topic };
	const link = await store.linkAt({ bot, ...place }, ctx);
	if (link === null || bridge.drafts.get(linkName({ bot, ...place })) !== draft) return;
	const say = (text: string) => answered(api, place, text, ctx);
	await toSession({ bridge, api, link, place, say }, { row, update, messages: [], command: "stop", name: "" }, ctx);
}

/** Whether `row`'s bot rests: its workspace is archived. */
async function resting({ things }: Bridge, { home }: BotRow, ctx: Context): Promise<boolean> {
	if (home === PI_WORKSPACE) return false;
	const [line] = await things.archivedOf({ workspaces: [home] }, ctx);
	return line?.archived === true;
}

function problemOf(error: unknown): BotProblem {
	if (!(error instanceof TelegramError)) return "failed";
	switch (error.code) {
		case 0:
			return "network";
		case 401:
		case 404:
			return "unauthorized";
		case 409:
			return "conflict";
		default:
			return "failed";
	}
}

/** Handles one message, or the parts of one album (see the file's head). */
async function handled(
	bridge: Bridge,
	bot: TelegramBotId,
	api: BotApi,
	update: number,
	parts: readonly TelegramMessage[],
	ctx: Context,
): Promise<void> {
	const { store } = bridge;
	const row = await store.bot({ bot }, ctx);
	const [message] = parts;
	if (row === null || message === undefined) return;
	const { chat } = message;
	if (message.migrate_to_chat_id !== undefined) {
		// Telegram's own words, about a group the bot is in: only an id that is known here changes.
		await store.migrate({ bot, from: chat.id, to: message.migrate_to_chat_id }, ctx);
		return;
	}
	const sender = senderOf(message);
	if (sender === undefined) return;
	const listed = (id: number) => row.allowed.some((one) => one.id === id);
	if (!listed(sender.id) && !(chat.type !== "private" && listed(chat.id))) {
		const where = chat.type === "private" ? "" : titleOf(chat);
		await store.refuse({ bot, refused: { id: sender.id, label: sender.name, chat: where, at: epochNow() } }, ctx);
		return;
	}
	const place: Place = {
		chat: chat.id,
		topic: message.is_topic_message === true ? (message.message_thread_id ?? 0) : 0,
	};
	const say = (text: string) => answered(api, place, text, ctx);
	const command = commandOf(message.text, row.username);
	// A command to another bot in the group.
	if (command === "other") return;
	const link = await store.linkAt({ bot, ...place }, ctx);
	if (link === null) {
		await store.see({ bot, chat: { ...place, title: placeTitle(message), forum: chat.is_forum === true } }, ctx);
		if (command === "start" || command === "id") await say(replies.start(place.chat, place.topic));
		else if (chat.type === "private") await say(replies.notLinked);
		return;
	}
	if (command === "start" || command === "id") return say(replies.startLinked(place.chat, place.topic));
	await toSession(
		{ bridge, api, link, place, say },
		{ row, update, messages: parts, command, name: sender.name },
		ctx,
	);
}

type Linked = {
	readonly bridge: Bridge;
	readonly api: BotApi;
	readonly link: LinkRow;
	readonly place: Place;
	readonly say: (text: string) => Promise<void>;
};

type Said = {
	readonly row: BotRow;
	readonly update: number;
	/** The message, or the parts of an album. */
	readonly messages: readonly TelegramMessage[];
	readonly command: string | undefined;
	readonly name: string;
};

/** Brings a linked chat's message, or its `/stop`, to its session. */
async function toSession(
	{ bridge, api, link, place, say }: Linked,
	{ row, update, messages, command, name }: Said,
	ctx: Context,
): Promise<void> {
	const { host, store, things } = bridge;
	const { bot, session, by } = link;
	const text = messages
		.map((message) => (message.text ?? message.caption ?? "").replace(mentionOf(row.username), "").trim())
		.filter((part) => part !== "")
		.join("\n\n");
	const files = messages.flatMap(filesOf);
	const [message] = messages;
	if (message !== undefined && text === "" && files.length === 0) {
		// A sticker or a place is something said; a joined member or a pinned message isn't.
		if (message.sticker ?? message.location ?? message.contact ?? message.poll) await say(replies.unsupported);
		return;
	}
	const late = AbortSignal.timeout(SESSION_MS);
	const bounded = withAbortSignal(
		ctx.abortSignal === undefined ? late : AbortSignal.any([ctx.abortSignal, late]),
		ctx,
	);
	const notes: string[] = [];
	let outcome: "placed" | "stopped" | "nothing" | "no-access" | "session-unavailable";
	try {
		outcome = await host.root(async (root) => {
			const access = await accessOf(things, session, by, root);
			if (access.kind !== "in") return access.kind;
			if (command === "stop") {
				if (!access.ticks.includes("stop")) return "no-access";
				const control = await root.get(SessionControl, { session });
				// Marked first: the run's end may be seen before this call's answer.
				const name = linkName({ bot, ...place });
				bridge.stopped.add(name);
				const { stopped } = await control.stop({}, root);
				if (!stopped) bridge.stopped.delete(name);
				return stopped ? "stopped" : "nothing";
			}
			if (!access.ticks.includes("send")) return "no-access";
			// The agent may take a while: Telegram shows "typing…" for a few seconds.
			await api.sendTyping(place, root.abortSignal).catch(() => undefined);
			const paths: string[] = [];
			if (files.length > 0) {
				const location = await locationOf(session, access.agentThing, root);
				for (const file of files) {
					const kept = await fetched({ bridge, api, link }, file, location, root);
					if (kept.kind === "kept") paths.push(kept.path);
					else notes.push(kept.note);
				}
			}
			const whole = [text, ...paths.map((path) => `Attached file: ${path}`)].filter((part) => part !== "");
			if (whole.length === 0) return "placed";
			const quote = message === undefined ? undefined : quoteOf(message, row);
			if (quote !== undefined) whole.unshift(quote);
			await said(
				session,
				{
					text: whole.join("\n\n"),
					name: `${name} (Telegram)`,
					id: `${row.botId}:${update}`,
					from: { bot, ...place },
				},
				root,
			);
			return "placed";
		}, bounded);
	} catch (error) {
		if (ctx.abortSignal?.aborted === true) throw error;
		reportError(`telegram: ${bot}: session ${session} took no message`, error, ctx);
		outcome = "session-unavailable";
	}
	for (const note of notes) await say(note);
	switch (outcome) {
		case "placed":
			return;
		case "stopped":
			return say(replies.stopped);
		case "nothing":
			return say(replies.nothingToStop);
		case "no-access":
		case "session-unavailable":
			await store.setLinkProblem({ bot, ...place, problem: outcome }, ctx);
			return say(outcome === "no-access" ? replies.noAccess : replies.sessionUnavailable);
	}
}

/** A file of a message, as it is kept on the session's machine. */
type Attached = { readonly file: TelegramFile; readonly name: string };

/** Brings one file to the session's machine; the note the sender gets when it can't. */
async function fetched(
	{ bridge, api, link }: Pick<Linked, "bridge" | "api" | "link">,
	{ file, name }: Attached,
	location: Location | null,
	ctx: Context,
): Promise<{ readonly kind: "kept"; readonly path: string } | { readonly kind: "not"; readonly note: string }> {
	if (location === null) return { kind: "not", note: replies.fileNoMachine(name) };
	if ((file.file_size ?? 0) > MAX_DOWNLOAD) return { kind: "not", note: replies.fileTooBig(name) };
	try {
		const bytes = await api.download(file.file_id, ctx.abortSignal);
		return { kind: "kept", path: await received(bridge, link.session, location, name, bytes, ctx) };
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		if (error instanceof TelegramError && /too big/i.test(error.message))
			return { kind: "not", note: replies.fileTooBig(name) };
		reportError(`telegram: ${link.bot}: a file for session ${link.session}`, error, ctx);
		return { kind: "not", note: replies.fileFailed(name) };
	}
}

/**
 * The message `message` answers, quoted, or the part of it its writer picked: only the bot's own words or an allowed
 * sender's. What someone else in a group wrote never reaches the agent.
 */
function quoteOf({ chat, quote, reply_to_message: to }: TelegramMessage, row: BotRow): string | undefined {
	if (to === undefined) return undefined;
	const listed = (id: number | undefined) => row.allowed.some((one) => one.id === id);
	const heard = to.from?.id === row.botId || listed(senderOf(to)?.id) || (chat.type !== "private" && listed(chat.id));
	const text = (quote?.text ?? to.text ?? to.caption ?? "").trim();
	if (!heard || text === "") return undefined;
	const cut = text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text;
	return cut.replace(/^/gm, "> ");
}

/** The files of `message`: a photo in its largest size, or the one file it carries. */
function filesOf(message: TelegramMessage): Attached[] {
	const photo = message.photo?.at(-1);
	if (photo !== undefined) return [{ file: photo, name: "photo.jpg" }];
	// An animation comes as a document too: once is enough.
	const named: readonly [TelegramFile | undefined, string][] = [
		[message.document, "file"],
		[message.audio, "audio.mp3"],
		[message.voice, "voice.ogg"],
		[message.video, "video.mp4"],
		[message.video_note, "video.mp4"],
	];
	for (const [file, name] of named) if (file !== undefined) return [{ file, name: safeName(file.file_name ?? name) }];
	return [];
}

/**
 * Who sent `message`: the chat it was sent as (a channel, or the group itself for an admin who stays anonymous), else
 * its person; none for another bot.
 */
function senderOf({
	from,
	sender_chat: as,
}: TelegramMessage): { readonly id: number; readonly name: string } | undefined {
	if (as !== undefined) return { id: as.id, name: titleOf(as) };
	if (from === undefined || from.is_bot) return undefined;
	return { id: from.id, name: label([from.first_name, from.last_name], from.username, from.id) };
}

function titleOf(chat: TelegramChat): string {
	return label([chat.title, chat.first_name, chat.last_name], chat.username, chat.id);
}

/** A chat's title, with its topic's name when the message says it. */
function placeTitle(message: TelegramMessage): string {
	const { chat, is_topic_message: inTopic } = message;
	if (inTopic !== true) return titleOf(chat);
	const created = message.forum_topic_created ?? message.reply_to_message?.forum_topic_created;
	return `${titleOf(chat)} › ${created?.name ?? message.message_thread_id}`.slice(0, MAX_LABEL);
}

function label(names: readonly (string | undefined)[], username: string | undefined, id: number): string {
	const name = names
		.filter((part) => part !== undefined && part !== "")
		.join(" ")
		// One line: the model reads the name in the sender's block.
		.replace(/\s+/g, " ")
		.trim();
	return (name || (username === undefined ? String(id) : `@${username}`)).slice(0, MAX_LABEL);
}

/** The command `text` starts with: `start`, `id` or `stop`; `other`: one for another bot; none for anything else. */
function commandOf(text: string | undefined, username: string): "start" | "id" | "stop" | "other" | undefined {
	const found = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?=\s|$)/i.exec(text ?? "");
	if (found === null) return undefined;
	if (found[2] !== undefined && found[2].toLowerCase() !== username.toLowerCase()) return "other";
	const name = found[1]!.toLowerCase();
	return name === "start" || name === "id" || name === "stop" ? name : undefined;
}

/** The bot's own @name at a message's start, as people in a group call it. */
function mentionOf(username: string): RegExp {
	return username === "" ? /^$/ : new RegExp(`^@${username.replace(/\W/g, "")}\\b[\\s,:]*`, "i");
}

/** Says something of the bot's own; a chat that can't be written to is no failure of the message. */
async function answered(api: BotApi, place: Place, text: string, ctx: Context): Promise<void> {
	try {
		await api.sendMessage(place, text, false, ctx.abortSignal);
	} catch (error) {
		if (ctx.abortSignal?.aborted === true) throw error;
		reportError("telegram: a reply wasn't sent", error, ctx);
	}
}
