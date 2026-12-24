// What the bridge reads of a session's transcript: its entries, which of them are final answers, and which chats the
// inputs waiting for one came from. A message from Telegram is placed as this plugin's own input kind, which says its
// chat: the answer goes back there and to no other linked chat.

import type { Ctx, PiRoamPrincipal, Reference } from "@earendil-works/pi-roam/v1";
import { withTicks } from "@earendil-works/pi-roam/v1";
import { drawnInput, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { AgentConversation, EntriesQuery, ImageReference } from "@earendil-works/pi-roam/v1/sessions";
import { linkName } from "./own.ts";
import { telegramPlugin } from "./plugin.ts";
import type { LinkKey } from "./store.ts";

/** An input from Telegram, by the chat or topic it was written in. The transcript draws it as any message. */
export const FromChat = telegramPlugin.entry<{ readonly bot: string; readonly chat: number; readonly topic: number }>(
	"message",
);

export type EntryId = NonNullable<EntriesQuery["minEntry"]>;

/** An entry of a transcript as the feed sends it (Durable's `EntryRecord`, its images as references). */
export type Entry = {
	readonly id: number;
	readonly kind: string;
	readonly data?: unknown;
	readonly model?: readonly Message[];
};
export type Call = {
	readonly type: "toolCall";
	readonly id: string;
	readonly name: string;
	readonly arguments?: unknown;
};
export type Part = { readonly type: string; readonly text?: string } | Call | ImageReference;
/** A call a script made: its arguments as JSON cut for display, and what it acted on, kept whole. */
export type ScriptCall = {
	readonly id: number;
	readonly name: string;
	readonly args?: string;
	readonly status?: string;
	readonly subject?: { readonly conversation?: unknown };
};
export type Message = {
	readonly role: string;
	readonly stopReason?: string;
	readonly toolName?: string;
	readonly toolCallId?: string;
	/** What a script's result keeps of the calls it made. */
	readonly details?: { readonly calls?: readonly ScriptCall[] };
	readonly content: string | readonly Part[];
};

/** A conversation's feed as its readers hold it. */
export type Reading = NonNullable<ReturnType<typeof readingOf>>;
export const readingOf = (feed: Reference<typeof AgentConversation>) => withTicks(feed, "read");

/** A final answer: its words (empty: it had none, thinking alone is no answer), and whether the model's limit cut it. */
export type Answer = { readonly text: string; readonly cut: boolean };

/** The answer `entry` ended its run with, if it did. */
export function answerOf({ kind, model }: Entry): Answer | undefined {
	const message = model?.[0];
	if (kind !== "pi.assistant" || message?.role !== "assistant") return undefined;
	const { content, stopReason } = message;
	if (stopReason !== "stop" && stopReason !== "length") return undefined;
	if (typeof content === "string") return { text: content.trim() === "" ? "" : content, cut: stopReason === "length" };
	// A call the limit cut off: the run goes on, or fails and says so.
	if (content.some(({ type }) => type === "toolCall")) return undefined;
	const text = content.map((part) => (part.type === "text" && "text" in part ? (part.text ?? "") : "")).join("");
	return { text: text.trim() === "" ? "" : text, cut: stopReason === "length" };
}

/**
 * Whether `entry` says that its run failed or was stopped. A call stopped with its run says `aborted`; one a restart cut
 * off says otherwise, and its run goes on.
 */
function brokeOff({ kind, data, model }: Entry): boolean {
	if (kind === "pi.tool-result") {
		const { diagnostics } = (data ?? {}) as { readonly diagnostics?: readonly { readonly code?: string }[] };
		return diagnostics?.at(-1)?.code === "aborted";
	}
	const reason = kind === "pi.assistant" ? model?.[0]?.stopReason : undefined;
	return reason === "error" || reason === "aborted";
}

/**
 * Who the next answer is for: the chats that asked, and every linked one once someone asked in Pi Roam or another plugin
 * did. Nobody known: no chat is told, rather than the wrong one.
 */
export class Askers {
	readonly #chats = new Set<string>();
	#everyone = false;
	#over = false;

	/** Takes in what `entry`, the one after the last taken in, says of them itself; what goes on with work: `join`. */
	add(entry: Entry): void {
		if (brokeOff(entry)) this.end();
		if (inputAuthor(entry) === undefined) return;
		this.#begin();
		const from = entry.kind === FromChat.kind ? (drawnInput(entry)?.data as LinkKey | undefined) : undefined;
		if (from === undefined) this.#everyone = true;
		else this.#chats.add(linkName(from));
	}

	/** Takes in an input that goes on with work which `asked` asked for; none: it can't be told who did. */
	join(asked: readonly Askers[]): void {
		this.#begin();
		for (const one of asked) {
			for (const chat of one.#chats) this.#chats.add(chat);
			this.#everyone ||= one.#everyone;
		}
	}

	/** Whether `other` are the same ones. */
	equals(other: Askers): boolean {
		const [mine, theirs] = [this.#chats, other.#chats];
		return (
			this.#everyone === other.#everyone && mine.size === theirs.size && [...mine].every((one) => theirs.has(one))
		);
	}

	/** Whoever asked before a run that broke off waits no more. */
	#begin(): void {
		if (!this.#over) return;
		this.#chats.clear();
		this.#everyone = false;
		this.#over = false;
	}

	/** Their run broke off. It may be tried again: they wait until something else is asked. */
	end(): void {
		this.#over = true;
	}

	/** Whether someone is known to have asked, and nothing broke off since. */
	get waiting(): boolean {
		return !this.#over && (this.#everyone || this.#chats.size > 0);
	}

	/** Whether the chat of link `key` asked. */
	asked(key: LinkKey): boolean {
		return this.#chats.has(linkName(key));
	}

	/** Whether the answer goes to the chat of link `key`. */
	include(key: LinkKey): boolean {
		return this.#everyone || this.asked(key);
	}
}

/** A request to people that the agent made (a question, an approval), as the transcript keeps it. */
export const REQUEST = "pi.things.request";

/** How a request ended, which starts the agent's next run: a question's answer, or any other's outcome. */
const SETTLED: ReadonlySet<string> = new Set(["pi.things.reply", "pi.things.request-status"]);

/** The agents lost an access they had for a while. It names no request, so nobody can tell who asked for it. */
const ACCESS_ENDED = "pi.things.elevation-ended";

const requestOf = ({ data }: Entry) => (data as { readonly request?: unknown } | undefined)?.request;

/** The tools an agent has another one work with: a subagent started, one written to, another session's agent. */
const SPAWN = "pi__subagents__tools__spawn";
const SEND = "pi__subagents__tools__send";
const SEND_SESSION = "pi__agent_to_agent__messages__send";

/** An agent that wrote to this one. */
type Helper = Extract<NonNullable<ReturnType<typeof inputAuthor>>, { kind: "subagent" | "conversation" | "agent" }>;

function helperOf(entry: Entry): Helper | undefined {
	const author = inputAuthor(entry);
	return author?.kind === "subagent" || author?.kind === "conversation" || author?.kind === "agent"
		? author
		: undefined;
}

/** Whether `call` gave `helper` work; `undefined`: its arguments were cut before they say to whom. */
function gaveWork({ name, args = "", status, subject }: ScriptCall, helper: Helper): boolean | undefined {
	if (helper.kind !== "agent" && name === SPAWN) return subject?.conversation === helper.conversation;
	const [tool, field, to] =
		helper.kind === "agent" ? [SEND_SESSION, "session", helper.session] : [SEND, "to", helper.name];
	if (name !== tool || (status !== undefined && status !== "ok")) return false;
	try {
		return (JSON.parse(args) as Record<string, unknown>)[field] === to;
	} catch {
		// Inside another argument's text the quotes are escaped, so what is found is the argument itself.
		const [, named] = new RegExp(`"${field}":("(?:[^"\\\\]|\\\\.)*")`).exec(args) ?? [];
		return named === undefined ? undefined : named === JSON.stringify(to);
	}
}

/** Whether `call` waited for its answer itself: the helper reports nothing of it. */
const waited = ({ name, args = "" }: ScriptCall) => name !== SEND_SESSION && /(?<!\\)"(?:wait|once)":true/.test(args);

/** How far back a transcript is searched: pages, and entries in each. */
const PAGES = 40;
const PAGE = 100;

/** The entries from `newest` (the last one when left out) back, newest first, as far as they are searched. */
async function* back(read: Reading, newest: number | undefined, ctx: Ctx<PiRoamPrincipal>): AsyncGenerator<Entry> {
	let before = newest;
	for (let page = 0; page < PAGES && before !== 0; page++) {
		const { items, more } = await read.entries(
			{ ...(before === undefined ? {} : { maxEntry: before as EntryId }), order: "descending", limit: PAGE },
			ctx,
		);
		// A page's newest entry is its last.
		const entries = items as readonly Entry[];
		yield* entries.toReversed();
		if (!more || entries.length === 0) return;
		before = entries[0]!.id - 1;
	}
}

/**
 * Looks up who asked, in the transcript `read`. A run stopped before it wrote anything leaves no entry, so `overs`, the
 * last entries of runs known to have broken off, are told too. One is made for each look: it remembers what it traced.
 */
export class AskerSearch {
	readonly #read: Reading;
	readonly #overs: ReadonlySet<number>;
	readonly #traced = new Map<number, Promise<readonly Askers[]>>();

	constructor(read: Reading, overs: readonly number[]) {
		this.#read = read;
		this.#overs = new Set(overs);
	}

	/** Who waits for an answer at entry `at` (the newest one when left out): the inputs since the last answer. */
	async at(at: number | undefined, ctx: Ctx<PiRoamPrincipal>): Promise<Askers> {
		const since: Entry[] = [];
		for await (const entry of back(this.#read, at, ctx)) {
			if (answerOf(entry) !== undefined) break;
			since.push(entry);
		}
		const askers = new Askers();
		for (const entry of since.toReversed()) await this.takeIn(askers, entry, ctx);
		return askers;
	}

	/**
	 * Takes `entry` in to `askers`. What the agent says once a request is settled, or once an agent it gave work to
	 * reports, is for whoever that was for: who approved it in Pi Roam doesn't make it everyone's.
	 */
	async takeIn(askers: Askers, entry: Entry, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		if (SETTLED.has(entry.kind) || entry.kind === ACCESS_ENDED || helperOf(entry) !== undefined) {
			const traced = this.#traced.get(entry.id) ?? this.#trace(entry, ctx);
			this.#traced.set(entry.id, traced);
			askers.join(await traced);
		} else askers.add(entry);
		if (this.#overs.has(entry.id)) askers.end();
	}

	async #trace(entry: Entry, ctx: Ctx<PiRoamPrincipal>): Promise<readonly Askers[]> {
		const helper = helperOf(entry);
		if (helper !== undefined) return this.#gaveWork(helper, entry.id, ctx);
		const request = requestOf(entry);
		if (request === undefined) return [];
		for await (const one of back(this.#read, entry.id - 1, ctx))
			if (one.kind === REQUEST && requestOf(one) === request) return [await this.at(one.id, ctx)];
		return [];
	}

	/**
	 * Who had the agent give `helper` the work it writes of at `entry`: all of it since what it wrote before that. Some of
	 * that may never be answered (a note), so where it was given for different ones, nobody can tell whose this is.
	 */
	async #gaveWork(helper: Helper, entry: number, ctx: Ctx<PiRoamPrincipal>): Promise<readonly Askers[]> {
		const found: number[] = [];
		let gaveAny = false;
		search: for await (const one of back(this.#read, entry - 1, ctx)) {
			const other = helperOf(one);
			// A note on the way ends no work; a report does, and so does another session's message.
			if (gaveAny && other !== undefined && other.kind !== "conversation" && isSame(other, helper)) break;
			for (const call of (one.model ?? []).flatMap(({ details }) => details?.calls ?? []).toReversed()) {
				const gave = gaveWork(call, helper);
				if (gave === undefined) return [];
				if (!gave) continue;
				gaveAny = true;
				if (!waited(call) && found.at(-1) !== one.id) found.push(one.id);
				if (call.name === SPAWN) break search;
			}
		}
		const askers: Askers[] = [];
		for (const id of found) askers.push(await this.at(id, ctx));
		return askers.every((one) => one.equals(askers[0]!)) ? askers.slice(0, 1) : [];
	}
}

function isSame(one: Helper, other: Helper): boolean {
	return one.kind === "agent"
		? other.kind === "agent" && one.session === other.session
		: other.kind !== "agent" && one.conversation === other.conversation;
}
