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
export type Message = {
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

/** Who the next answer is for: the chats that asked, and everyone once someone asked elsewhere or nobody did. */
export class Askers {
	readonly #chats = new Set<string>();
	#others = false;
	#over = false;
	/** Someone asked, and nobody can tell who: no chat is told rather than the wrong one. */
	#lost = false;

	/** Takes in what `entry`, the one after the last taken in, says of them; a settlement goes to `join`. */
	add(entry: Entry): void {
		if (brokeOff(entry)) this.end();
		if (inputAuthor(entry) === undefined) return;
		this.#begin();
		const from = entry.kind === FromChat.kind ? (drawnInput(entry)?.data as LinkKey | undefined) : undefined;
		if (from === undefined) this.#others = true;
		else this.#chats.add(linkName(from));
	}

	/** Takes in `asked`, who had asked when the request settled now was raised; `undefined`: it wasn't found. */
	join(asked: Askers | undefined): void {
		this.#begin();
		if (asked === undefined) this.#lost = true;
		else if (asked.#known) {
			for (const chat of asked.#chats) this.#chats.add(chat);
			this.#others ||= asked.#others;
			this.#lost ||= asked.#lost;
		} else this.#others = true;
	}

	/** Whoever asked before a run that broke off waits no more. */
	#begin(): void {
		if (!this.#over) return;
		this.#chats.clear();
		this.#others = false;
		this.#lost = false;
		this.#over = false;
	}

	/** Their run broke off. It may be tried again: they wait until something else is asked. */
	end(): void {
		this.#over = true;
	}

	/** Whether someone is known to have asked, and nothing broke off since. */
	get waiting(): boolean {
		return !this.#over && this.#known;
	}

	get #known(): boolean {
		return this.#others || this.#lost || this.#chats.size > 0;
	}

	/** Whether the chat of link `key` asked. */
	asked(key: LinkKey): boolean {
		return this.#chats.has(linkName(key));
	}

	/** Whether the answer goes to the chat of link `key`. */
	include(key: LinkKey): boolean {
		return !this.#known || this.#others || this.asked(key);
	}
}

/** A request to people that the agent made (a question, an approval), as the transcript keeps it. */
export const REQUEST = "pi.things.request";

/** How a request ended, which starts the agent's next run: a question's answer, or any other's outcome. */
const SETTLED: ReadonlySet<string> = new Set(["pi.things.reply", "pi.things.request-status"]);

const requestOf = ({ data }: Entry) => (data as { readonly request?: unknown } | undefined)?.request;

/** How far back a settled request is looked for, in pages of `REQUEST_PAGE` entries. */
const REQUEST_PAGES = 20;
const REQUEST_PAGE = 100;

/**
 * Takes `entry` in to `askers`. What the agent says once a request is settled is for whoever it raised the request for:
 * who approved it in Pi Roam doesn't make it everyone's.
 */
export async function takeIn(askers: Askers, read: Reading, entry: Entry, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	if (!SETTLED.has(entry.kind)) return askers.add(entry);
	const request = requestOf(entry);
	let before = entry.id - 1;
	for (let page = 0; page < REQUEST_PAGES && before > 0; page++) {
		const { items, more } = await read.entries(
			{ maxEntry: before as EntryId, order: "descending", limit: REQUEST_PAGE },
			ctx,
		);
		const entries = items as readonly Entry[];
		const raised = entries.find((one) => one.kind === REQUEST && requestOf(one) === request);
		if (raised !== undefined) return askers.join(await askersAt(read, { at: raised.id, over: 0 }, ctx));
		if (!more || entries.length === 0) break;
		before = entries[0]!.id - 1;
	}
	askers.join(undefined);
}

/** How far back the inputs of an answer are looked for: pages, and entries in each. */
const PAGES = 10;
const PAGE = 50;

/**
 * Who waits for an answer at entry `at` (the newest one when left out): the inputs since the last answer before it. A
 * run stopped before it wrote anything leaves no entry, so `over`, the last entry of a run known to have broken off, is
 * told too.
 */
export async function askersAt(
	read: Reading,
	{ at, over }: { readonly at?: number; readonly over: number },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Askers> {
	const since: Entry[] = [];
	let before = at;
	pages: for (let page = 0; page < PAGES && before !== 0; page++) {
		const { items, more } = await read.entries(
			{ ...(before === undefined ? {} : { maxEntry: before as EntryId }), order: "descending", limit: PAGE },
			ctx,
		);
		// A page's newest entry is its last.
		for (const entry of (items as readonly Entry[]).toReversed()) {
			if (answerOf(entry) !== undefined) break pages;
			since.push(entry);
			before = entry.id - 1;
		}
		if (!more || items.length === 0) break;
	}
	const askers = new Askers();
	for (const entry of since.toReversed()) {
		await takeIn(askers, read, entry, ctx);
		if (entry.id === over) askers.end();
	}
	return askers;
}
