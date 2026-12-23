// Pi Roam to Telegram: one linked chat, following its session's main conversation. Each final answer (an assistant
// message that ended its run with words) goes to the chat once its run is over, whoever asked for it, with the images
// tools made on the way and the files of the session's own that it links to. What was said before the chat was linked
// never goes there. The link's cursor moves after each answer: a restart in between sends that one again rather than
// never. A run a Telegram message began that ends without an answer says so.

import {
	type Context,
	type Ctx,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	sleep,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentConversation,
	AgentKind,
	type ConversationInfo,
	type EntriesQuery,
	type ImageReference,
} from "@earendil-works/pi-roam/v1/sessions";
import { type BotApi, MAX_TEXT, type Outgoing, type Place, TelegramError } from "./bot-api.ts";
import type { LinkProblem } from "./contract.ts";
import { isPhoto, linkedFile } from "./files.ts";
import { chunksOf, filesIn, htmlOf } from "./format.ts";
import { type Bridge, linkName } from "./own.ts";
import { telegramPlugin } from "./plugin.ts";
import { type Progress, showProgress } from "./progress.ts";
import { replies } from "./replies.ts";
import { accessOf, locationOf, newestEntry } from "./session.ts";
import type { LinkKey, LinkRow } from "./store.ts";

/** How many entries one read takes, and how many files go with one answer. */
const PAGE = 100;
const MAX_FILES = 10;

/** The waits after a delivery that failed for now, and how often an unreachable session is looked at again. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;

/** A conversation's feed as its readers hold it. */
type Reading = NonNullable<ReturnType<typeof readingOf>>;
const readingOf = (feed: Reference<typeof AgentConversation>) => withTicks(feed, "read");

type EntryId = NonNullable<EntriesQuery["minEntry"]>;

/** An entry of a transcript as the feed sends it (Durable's `EntryRecord`, its images as references). */
type Entry = {
	readonly id: number;
	readonly kind: string;
	readonly data?: unknown;
	readonly model?: readonly Message[];
};
type Call = { readonly type: "toolCall"; readonly id: string; readonly name: string; readonly arguments?: unknown };
type Part = { readonly type: string; readonly text?: string } | Call | ImageReference;
type Message = {
	readonly role: string;
	readonly stopReason?: string;
	readonly toolName?: string;
	readonly toolCallId?: string;
	/** What a script's result keeps of the calls it made. */
	readonly details?: {
		readonly calls?: readonly { readonly id: number; readonly name: string; readonly args?: string }[];
	};
	readonly content: string | readonly Part[];
};

/** Follows link `key` to session `session` until the link is gone; rejects once `ctx` is aborted. */
export async function follow(
	bridge: Bridge,
	key: LinkKey,
	session: LinkRow["session"],
	api: BotApi,
	ctx: Context,
): Promise<void> {
	let failures = 0;
	const delivered = () => {
		failures = 0;
	};
	for (;;) {
		let problem: LinkProblem = "failed";
		try {
			const ended = await bridge.host.root((root) => following({ bridge, key, session, api, delivered }, root), ctx);
			if (ended === "gone") return;
			problem = ended;
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			reportError(`telegram: ${key.bot}: session ${session} to chat ${key.chat}`, error, ctx);
		}
		await bridge.store.setLinkProblem({ ...key, problem }, ctx);
		await sleep(Math.min(RETRY_MS * 2 ** failures++, RETRY_MAX_MS), ctx);
	}
}

type Following = {
	readonly bridge: Bridge;
	readonly key: LinkKey;
	readonly session: LinkRow["session"];
	readonly api: BotApi;
	/** A look at the session went through: the next failure starts over. */
	readonly delivered: () => void;
};

/** Holds the session's agent thing and delivers at each change of it; why it had to stop. */
async function following(
	{ bridge, key, session, api, delivered }: Following,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<"gone" | "no-access" | "session-unavailable"> {
	const { store, things } = bridge;
	const linked = await store.linkAt(key, ctx);
	if (linked?.session !== session) return "gone";
	const first = await accessOf(things, session, linked.by, ctx);
	if (first.kind !== "in") return first.kind;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: first.agentThing });
	const conversations = await agent.conversations.watch(ctx);
	const main = await agent.main.watch(ctx);
	const changes = signalled(ctx);
	let progress: Progress | undefined;
	try {
		for (const watch of [conversations, main]) {
			watch.start(async (call) => (call.kind === "failed" ? changes.fail(call.error) : changes.tell()));
		}
		for (;;) {
			changes.taken();
			const link = await store.linkAt(key, ctx);
			if (link?.session !== session) return "gone";
			const mine = agent.main.value;
			const info = agent.conversations.value.rows.find(({ conversation }) => conversation === mine);
			if (info?.run.kind === "busy") {
				// The run going on is another than the one this chat stopped, if it did.
				if (progress === undefined) bridge.stopped.delete(linkName(key));
				progress ??= showProgress({ bridge, key, session, api, conversation: info.conversation }, ctx);
			} else {
				// Over before the answer goes: a draft after it would stand there as if the agent still wrote.
				await progress?.stop();
				progress = undefined;
			}
			if (info !== undefined && info.run.kind !== "busy" && !upToDate(link, info)) {
				const access = await accessOf(things, session, link.by, ctx);
				if (access.kind !== "in") return access.kind;
				if (!access.ticks.includes("read")) return "no-access";
				await deliver({ bridge, key, api, link, info, agentThing: access.agentThing }, ctx);
			}
			delivered();
			// Reached and nothing to send: a trouble from before is over.
			if (link.problem === "no-access" || link.problem === "session-unavailable" || link.problem === "failed")
				await store.setLinkProblem({ ...key, problem: null }, ctx);
			await changes.next();
		}
	} finally {
		await progress?.stop();
		await conversations.stop();
		await main.stop();
		agent.release();
	}
}

/** Whether `link`'s cursor is at `info`'s newest activity: nothing to read, so no worker is started for it. */
function upToDate(link: LinkRow, info: ConversationInfo): boolean {
	return link.conversation === info.conversation && info.lastActivityAt <= link.at;
}

type Delivery = {
	readonly bridge: Bridge;
	readonly key: LinkKey;
	readonly api: BotApi;
	readonly link: LinkRow;
	readonly info: ConversationInfo;
	readonly agentThing: Parameters<typeof locationOf>[1];
};

/** Sends what the main conversation answered since the link's cursor, and moves the cursor past it. */
async function deliver(
	{ bridge, key, api, link, info, agentThing }: Delivery,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { store } = bridge;
	const { conversation, lastActivityAt } = info;
	const { session } = link;
	const place: Place = { chat: key.chat, topic: key.topic };
	const moved = (entry: number, at: number, ok?: true) =>
		store.advance(
			{ ...key, session, conversation, entry, at: at as LinkRow["at"], ...(ok === undefined ? {} : { ok }) },
			ctx,
		);
	// Another conversation became the main one: it is followed from here on, what it said before stays in Pi Roam.
	if (link.conversation !== conversation) {
		await moved(await newestEntry(session, conversation, ctx), lastActivityAt);
		return;
	}
	const feed = await ctx.get(AgentConversation, { session, conversation });
	try {
		// The server has every tick there.
		const read = withTicks(feed, "read")!;
		const row = await store.bot({ bot: key.bot }, ctx);
		// A private chat's person taken off the list: nothing goes to them, now or once they are back.
		const heard = key.chat < 0 || row?.allowed.some(({ id }) => id === key.chat) === true;
		let images: ImageReference[] = [];
		let asked = false;
		let cursor = link.entry;
		for (;;) {
			const { items, more } = await read.entries(
				{ minEntry: (cursor + 1) as EntryId, order: "ascending", limit: PAGE },
				ctx,
			);
			for (const entry of items as readonly Entry[]) {
				cursor = Math.max(cursor, entry.id);
				const author = inputAuthor(entry);
				if (author !== undefined) {
					asked ||= author.kind === "plugin" && author.plugin === telegramPlugin.name;
					continue;
				}
				if (entry.kind === REQUEST && heard) {
					const text = await questionOf(read, entry, ctx);
					await attempt(() => api.sendMessage(place, text, false, ctx.abortSignal));
					await moved(entry.id, link.at);
					continue;
				}
				images.push(...madeImages(entry));
				const answer = finalAnswer(entry);
				if (answer === undefined) continue;
				if (heard) {
					const files = await filesOf({ bridge, session, agentThing, conversation, answer, images }, ctx);
					const sent = await attempt(() => send(api, place, answer, files, ctx));
					if (sent === "refused") await store.setLinkProblem({ ...key, problem: "chat-refused" }, ctx);
					// Its time stays the last look's until the whole read went through.
					await moved(entry.id, link.at, sent === "sent" ? true : undefined);
				}
				asked = false;
				images = [];
			}
			if (!more || items.length === 0) break;
		}
		if (asked && heard && (info.run.kind === "failed" || info.run.kind === "stopped")) {
			const text = info.run.kind === "failed" ? replies.runFailed : replies.runStopped;
			// Whoever stopped it from this chat was answered there already.
			if (info.run.kind === "failed" || !bridge.stopped.delete(linkName(key)))
				await attempt(() => api.sendMessage(place, text, false, ctx.abortSignal));
		}
		await moved(cursor, lastActivityAt);
	} finally {
		feed.release();
	}
}

/** A request to people that the agent made (a question, an approval), as the transcript keeps it. */
const REQUEST = "pi.things.request";

/** The harness's tool that asks people in the session a question. */
const ASK = /(^|__)ask$/;

/** How far before a request its call is looked for, in entries. */
const CALL_WITHIN = 50;

/**
 * What the chat is told of a request: a question's own words, which a message here answers as well; of any other, or of
 * one put to certain people, only that it waits in Pi Roam.
 */
async function questionOf(
	read: Pick<Reading, "entries">,
	{ id, data }: Entry,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	const call = (data as { readonly toolCall?: unknown } | undefined)?.toolCall;
	const { items } = await read.entries({ maxEntry: id as EntryId, order: "descending", limit: CALL_WITHIN }, ctx);
	const messages = (items as readonly Entry[]).flatMap(({ model }) => model ?? []);
	const asked = typeof call === "string" ? callOf(messages, call) : undefined;
	const input = asked?.input as { question?: unknown; choices?: unknown; to?: unknown } | null | undefined;
	if (asked === undefined || !ASK.test(asked.name) || typeof input?.question !== "string" || input.to !== undefined)
		return replies.asksInRoam;
	const choices = Array.isArray(input.choices) ? input.choices.filter((one) => typeof one === "string") : [];
	return replies.asks(input.question, choices).slice(0, MAX_TEXT);
}

/** Call `id` among `messages`: the model's own, or one a script made (`<script's call>/c<number>`), kept in its result. */
function callOf(
	messages: readonly Message[],
	id: string,
): { readonly name: string; readonly input: unknown } | undefined {
	const [, script, number] = /^(.+)\/c(\d+)$/.exec(id) ?? [];
	for (const { content, toolCallId, details } of messages) {
		if (script !== undefined && toolCallId === script) {
			const nested = details?.calls?.find((call) => call.id === Number(number));
			return nested === undefined ? undefined : { name: nested.name, input: parsed(nested.args) };
		}
		if (typeof content === "string") continue;
		const own = content.find((part): part is Call => part.type === "toolCall" && "id" in part && part.id === id);
		if (own !== undefined) return { name: own.name, input: own.arguments };
	}
	return undefined;
}

/** A script's call's arguments; none when they were cut to be kept. */
function parsed(json: string | undefined): unknown {
	try {
		return JSON.parse(json ?? "");
	} catch {
		return undefined;
	}
}

/** An answer's words, when `entry` is a final one: it ended its run, with words (thinking alone is no answer). */
function finalAnswer({ kind, model }: Entry): string | undefined {
	const message = model?.[0];
	if (kind !== "pi.assistant" || message?.role !== "assistant" || message.stopReason !== "stop") return undefined;
	const { content } = message;
	const text =
		typeof content === "string"
			? content
			: content.map((part) => (part.type === "text" && "text" in part ? (part.text ?? "") : "")).join("");
	return text.trim() === "" ? undefined : text;
}

/** The images tools answered in `entry`, but for a file the agent only read. */
function madeImages({ model }: Entry): ImageReference[] {
	return (model ?? []).flatMap(({ role, toolName, content }) =>
		role !== "toolResult" || toolName === "read" || typeof content === "string"
			? []
			: content.filter((part): part is ImageReference => part.type === "image"),
	);
}

type Files = {
	readonly bridge: Bridge;
	readonly session: LinkRow["session"];
	readonly agentThing: Delivery["agentThing"];
	readonly conversation: ConversationKey;
	readonly answer: string;
	readonly images: readonly ImageReference[];
};

/** A file to send, or the name of one that can't go. */
type Leaving = Outgoing | { readonly missing: string };

/** The files that go with an answer: those of the session's it links to, else the images made for it. */
async function filesOf(
	{ bridge, session, agentThing, conversation, answer, images }: Files,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Leaving[]> {
	const files: Leaving[] = [];
	const paths = filesIn(answer);
	const location = paths.length === 0 ? null : await locationOf(session, agentThing, ctx);
	if (location !== null) {
		for (const path of paths.slice(0, MAX_FILES)) {
			try {
				const read = await linkedFile(bridge, session, location, path, ctx);
				if (read.kind === "file") files.push(read.file);
				else if (read.kind === "refused") files.push({ missing: path });
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				// The machine is away: the words still go.
				reportError(`telegram: a file of session ${session}`, error, ctx);
				files.push({ missing: path });
			}
		}
	}
	if (images.length === 0) return files;
	const feed = await ctx.get(AgentConversation, { session, conversation });
	try {
		for (const { ref, mimeType } of images.slice(0, MAX_FILES - files.length)) {
			const name = `image.${mimeType.replace(/^image\//, "").replace(/\W.*$/, "") || "png"}`;
			const bytes = await withTicks(feed, "read")!.image(ref, ctx);
			// One the answer links to as a file is there already.
			if (files.some((file) => "bytes" in file && Buffer.from(file.bytes).equals(bytes))) continue;
			files.push({ name, mimeType, bytes });
		}
	} finally {
		feed.release();
	}
	return files;
}

/** Sends an answer: its words in as many messages as they take, then its files. */
async function send(
	api: BotApi,
	place: Place,
	answer: string,
	files: readonly Leaving[],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const signal = ctx.abortSignal;
	for (const chunk of chunksOf(answer)) {
		await patiently(async () => {
			try {
				await api.sendMessage(place, htmlOf(chunk), true, signal);
			} catch (error) {
				if (!(error instanceof TelegramError) || !/can't parse|too long/i.test(error.message)) throw error;
				await api.sendMessage(place, chunk, false, signal);
			}
		}, ctx);
	}
	for (const file of files) {
		if ("missing" in file) {
			await patiently(() => api.sendMessage(place, replies.outFileFailed(file.missing), false, signal), ctx);
			continue;
		}
		try {
			await patiently(async () => {
				if (!isPhoto(file)) return api.sendFile("sendDocument", place, file, signal);
				try {
					await api.sendFile("sendPhoto", place, file, signal);
				} catch (error) {
					// Too wide or too tall for a photo: it goes as it is.
					if (!(error instanceof TelegramError) || error.code !== 400) throw error;
					await api.sendFile("sendDocument", place, file, signal);
				}
			}, ctx);
		} catch (error) {
			if (!(error instanceof TelegramError) || error.passing) throw error;
			// The words went through: a file Telegram won't take costs only itself.
			await patiently(() => api.sendMessage(place, replies.outFileFailed(file.name), false, signal), ctx);
		}
	}
}

/** How often one call is tried again while Telegram asks to wait or doesn't answer. */
const TRIES = 5;

/** Makes `call`, again after the wait Telegram asks for (or a growing one) while it fails for now. */
async function patiently(call: () => Promise<void>, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	for (let tried = 1; ; tried++) {
		try {
			return await call();
		} catch (error) {
			if (ctx.abortSignal?.aborted === true || !(error instanceof TelegramError)) throw error;
			if (!error.passing || tried === TRIES) throw error;
			await sleep((error.retryAfter ?? 2 ** (tried - 1)) * 1000, ctx);
		}
	}
}

/**
 * Whether what `call` sends went, or Telegram won't have it in this chat ever (blocked, no such chat or topic): trying
 * again would hold up every later answer. Anything else is thrown, to be tried again.
 */
async function attempt(call: () => Promise<void>): Promise<"sent" | "refused"> {
	try {
		await call();
		return "sent";
	} catch (error) {
		if (
			error instanceof TelegramError &&
			(error.code === 400 || error.code === 403) &&
			error.migratedTo === undefined
		)
			return "refused";
		throw error;
	}
}

/** Changes told between two looks: `next` waits for one not taken yet, and throws what `fail` was given. */
function signalled(ctx: Ctx<PiRoamPrincipal>) {
	let told = false;
	let failed: { readonly error: unknown } | undefined;
	let wake: (() => void) | undefined;
	const tell = () => {
		told = true;
		wake?.();
	};
	return {
		tell,
		fail: (error: unknown) => {
			failed = { error };
			tell();
		},
		/** The look that starts now sees every change told so far. */
		taken: () => {
			told = false;
		},
		next: async () => {
			const signal = ctx.abortSignal;
			while (!told) {
				signal?.throwIfAborted();
				await new Promise<void>((resolve) => {
					wake = resolve;
					signal?.addEventListener("abort", () => resolve(), { once: true });
				});
			}
			if (failed !== undefined) throw failed.error;
		},
	};
}
