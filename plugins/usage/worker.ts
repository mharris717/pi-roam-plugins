// Worker facet for `rcarmo.usage`: follows the usage ledgers Pi Roam keeps for every conversation of the session
// (main, forks and subagents), finds prompt-cache misses in their entries, and sends what changed to
// `SessionUsageFeed` on the server. Gives the session's agents the ledger tool.

import { setTimeout as delay } from "node:timers/promises";
import {
	awaitWithContext,
	type Context,
	contribute,
	defineFacet,
	type Reference,
	type RegistryValue,
	reportError,
} from "@earendil-works/pi-roam/v1";
import { COMPATIBLE_TYPE } from "@earendil-works/pi-roam/v1/providers";
import {
	type ConversationId,
	type Cursor,
	type EntryId,
	type EntryRecord,
	type Harness,
	type Usage,
	UsageDoc,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type OpenHarness,
	SessionHarness,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { dayOf } from "./calendar.ts";
import { addTotals, emptyTotals, LEDGER_SWITCHES, LedgerKind, type Rebill, type Totals } from "./contract.ts";
import { LEDGER_DESCRIPTION, LEDGER_INSTRUCTIONS, ledgerTool } from "./ledger-tool.ts";
import { type Counter, MAX_COUNTERS_PER_REPORT, MAX_REBILLS_PER_REPORT, SessionUsageFeed } from "./own.ts";
import { usagePlugin } from "./plugin.ts";
import { CacheFollower } from "./rebills.ts";

const SCAN_BATCH = 100;
const DEBOUNCE_MS = 250;
const RETRY_MS = 1_500;
const MAX_RETRY_MS = 60_000;

function amount(value: number | undefined): number {
	return value !== undefined && Number.isFinite(value) ? Math.min(Math.max(0, value), Number.MAX_SAFE_INTEGER) : 0;
}

function toTotals(usage: Usage): Totals {
	return {
		input: amount(usage.input),
		output: amount(usage.output),
		cacheRead: amount(usage.cacheRead),
		cacheWrite: amount(usage.cacheWrite),
		reasoning: amount(usage.reasoning),
		total: amount(usage.totalTokens),
		cost: amount(usage.cost.total),
	};
}

/** Reads the ledgers and entries of one open harness, each entry once. */
class SessionReader {
	readonly #durable: Harness;
	readonly #conversations = new Map<ConversationId, { readonly cache: CacheFollower; next: number }>();
	readonly #endpoints = new Map<string, string>();
	/** What the answers read so far add up to, by counter and day. */
	readonly #days = new Map<string, Map<string, Totals>>();
	/** The misses found and not yet sent. */
	readonly rebills: Rebill[] = [];

	constructor(durable: Harness) {
		this.#durable = durable;
	}

	async read(context: Context): Promise<Counter[]> {
		const conversations: ConversationId[] = [];
		let cursor: Cursor | undefined;
		do {
			const page = await this.#durable.commit((tx) => tx.scanConversations({}, SCAN_BATCH, cursor), context);
			conversations.push(...page.items.map((record) => record.id));
			cursor = page.next;
		} while (cursor !== undefined);

		const counters: Counter[] = [];
		for (const conversation of conversations) {
			// Entries first: a ledger read after them has at least what they add up to.
			await this.#readEntries(conversation, context);
			const ledger = await this.#durable.snapshot(UsageDoc, conversation, context);
			for (const [key, usage] of Object.entries(ledger?.models ?? {})) {
				// Keyed `<provider>/<model id>`; a model id may hold slashes of its own.
				const slash = key.indexOf("/");
				if (slash <= 0 || slash === key.length - 1) continue;
				const id = `${conversation}:models:${key}`;
				counters.push({
					id,
					provider: await this.#providerOf(conversation, key.slice(0, slash), key.slice(slash + 1), context),
					model: key.slice(slash + 1),
					usage: toTotals(usage),
					days: [...(this.#days.get(id) ?? [])].map(([day, sums]) => ({ day, usage: { ...sums } })),
				});
			}
			for (const [tool, usage] of Object.entries(ledger?.tools ?? {})) {
				counters.push({ id: `${conversation}:tools:${tool}`, provider: "", model: tool, usage: toTotals(usage) });
			}
		}
		return counters;
	}

	/**
	 * Every compatible endpoint has the one provider type, so the endpoint itself is taken from the model the conversation
	 * is set to while it matches, and remembered for when it is set to another.
	 */
	async #providerOf(conversation: ConversationId, type: string, model: string, context: Context): Promise<string> {
		if (type !== COMPATIBLE_TYPE) return type;
		const key = `${conversation}/${model}`;
		const handle = await this.#durable.conversation(conversation, context);
		const set = (await handle?.agent(context))?.model;
		if (set?.modelId === model) this.#endpoints.set(key, set.provider);
		return this.#endpoints.get(key) ?? type;
	}

	async #readEntries(conversation: ConversationId, context: Context): Promise<void> {
		const handle = await this.#durable.conversation(conversation, context);
		if (handle === undefined) return;
		let state = this.#conversations.get(conversation);
		if (state === undefined) {
			state = { cache: new CacheFollower(), next: 0 };
			this.#conversations.set(conversation, state);
		}
		let cursor: Cursor | undefined;
		do {
			const page = await handle.entries(
				// An entry id is Durable's branded number, and the next one is higher.
				{ minEntryId: state.next as EntryId, order: "ascending" },
				SCAN_BATCH,
				cursor,
				context,
			);
			for (const entry of page.items) {
				state.next = entry.id + 1;
				const rebill = state.cache.follow(entry);
				// A fork's history starts with its parent's entries, which are the parent's to count.
				if (entry.conversationId !== conversation) continue;
				if (rebill !== undefined) {
					const provider = await this.#providerOf(conversation, rebill.provider, rebill.model, context);
					this.rebills.push({ ...rebill, id: `${conversation}:${entry.id}`, provider });
				}
				this.#date(conversation, entry);
			}
			cursor = page.next;
		} while (cursor !== undefined);
	}

	#date(conversation: ConversationId, entry: EntryRecord): void {
		const message = entry.model?.[0];
		if (message?.role !== "assistant") return;
		const id = `${conversation}:models:${message.provider}/${message.model}`;
		const days = this.#days.get(id) ?? new Map<string, Totals>();
		this.#days.set(id, days);
		const day = dayOf(message.timestamp);
		days.set(day, addTotals(days.get(day) ?? emptyTotals(), toTotals(message.usage)));
	}
}

/** How long the ledger tool waits for the session's own report before it answers without it. */
const FLUSH_MS = 3_000;

/** Asks the reporter to send now what it has not sent yet, and waits until the server has it. */
class Flusher {
	#waiting: (() => void)[] = [];
	#asked = Promise.withResolvers<void>();

	async flush(context: Context): Promise<void> {
		const sent = Promise.withResolvers<void>();
		this.#waiting.push(sent.resolve);
		this.#asked.resolve();
		const late = new AbortController();
		const timer = delay(FLUSH_MS, undefined, { signal: late.signal }).catch(() => {});
		try {
			await awaitWithContext(Promise.race([sent.promise, timer]), context);
		} finally {
			late.abort();
		}
	}

	/** Resolves once someone waits. */
	get asked(): Promise<void> {
		return this.#asked.promise;
	}

	/** Those waiting now, whom a report that starts from here on serves; call it once that report is sent. */
	take(): () => void {
		const served = this.#waiting;
		this.#waiting = [];
		this.#asked = Promise.withResolvers<void>();
		return () => {
			for (const resolve of served) resolve();
		};
	}
}

export default defineFacet((host, self) => {
	const flusher = new Flusher();
	switchedTools(self, LedgerKind, [ledgerTool((context) => flusher.flush(context))]);
	switchesTools(self, LedgerKind, {
		description: LEDGER_DESCRIPTION,
		instructions: LEDGER_INSTRUCTIONS,
		names: LEDGER_SWITCHES,
		seed: "Usage ledger",
	});
	contribute(host, usagePlugin.id("reporter"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);
		self.onLive(async (ctx) => {
			const feed = runtime.value.host.hold(SessionUsageFeed, {}, ctx);
			try {
				await follow(feed, harness, flusher, (count) => busy.set(count), ctx);
			} finally {
				feed.release();
			}
		});
	});
});

async function follow(
	feed: Reference<typeof SessionUsageFeed>,
	harness: RegistryValue<OpenHarness | undefined>,
	flusher: Flusher,
	setBusy: (count: number) => void,
	context: Context,
): Promise<void> {
	let wake = Promise.withResolvers<void>();
	let durable: Harness | undefined;
	let retry = RETRY_MS;
	let reader: SessionReader | undefined;
	let observation: { detach(): void } | undefined;
	/** The ledgers as this harness opened with them, until the server has them. */
	let opening: Promise<Counter[]> | undefined;
	/** Whether something was committed since the ledgers were last read. */
	let pending = false;
	/** What the server has of each counter, as JSON. */
	let sent = new Map<string, string>();

	const trigger = () => {
		pending = true;
		setBusy(1);
		wake.resolve();
	};

	const readOpening = (from: SessionReader) => {
		opening = from.read(context);
		opening.catch(() => {}); // awaited, and retried, by the loop below
	};

	const attach = (open: OpenHarness | undefined) => {
		const next = open === undefined || open.closing ? undefined : open.durable;
		if (next === durable) return;
		observation?.detach();
		observation = undefined;
		durable = next;
		reader = next === undefined ? undefined : new SessionReader(next);
		opening = undefined;
		sent = new Map();
		if (next === undefined || reader === undefined) return;
		observation = next.observeCommits({
			advance: ({ changes }) => {
				if (changes.some((change) => change.type === "document")) trigger();
			},
			end: () => {},
		});
		readOpening(reader);
		trigger();
	};

	const send = async (counters: readonly Counter[], rebills: Rebill[], isOpening: boolean) => {
		const changed = counters.filter((counter) => sent.get(counter.id) !== JSON.stringify(counter.usage));
		const acknowledged = sent;
		for (let start = 0; start < changed.length; start += MAX_COUNTERS_PER_REPORT) {
			const batch = changed.slice(start, start + MAX_COUNTERS_PER_REPORT);
			// Only an opening report asks for the days: a later gain is today's.
			const plain = isOpening ? batch : batch.map(({ days: _, ...counter }) => counter);
			await feed.record({ opening: isOpening, counters: plain, rebills: [] }, context);
			for (const counter of batch) acknowledged.set(counter.id, JSON.stringify(counter.usage));
		}
		while (rebills.length > 0) {
			const batch = rebills.slice(0, MAX_REBILLS_PER_REPORT);
			await feed.record({ opening: isOpening, counters: [], rebills: batch }, context);
			rebills.splice(0, batch.length);
		}
	};

	const watch = await harness.watch(context);
	try {
		watch.start(async () => attach(harness.value));
		attach(harness.value);
		for (;;) {
			await awaitWithContext(Promise.race([wake.promise, flusher.asked]), context);
			await awaitWithContext(Promise.race([delay(DEBOUNCE_MS), flusher.asked]), context);
			const served = flusher.take();
			wake = Promise.withResolvers<void>();
			pending = false;
			const reading = reader;
			try {
				if (reading !== undefined && opening !== undefined) {
					await send(await opening, reading.rebills, true);
					if (reader !== reading) {
						// Another harness opened and woke this loop, or this one closed and nothing will.
						setBusy(pending ? 1 : 0);
						served();
						continue;
					}
					opening = undefined;
				}
				if (reading !== undefined) await send(await reading.read(context), reading.rebills, false);
				served();
			} catch (error) {
				if (context.abortSignal?.aborted) return;
				if (reader !== reading) {
					setBusy(pending ? 1 : 0);
					served();
					continue;
				}
				served(); // the tool answers with what the server has
				reportError("usage: recording session usage", error, context);
				opening?.catch(() => {
					if (reading !== undefined && reader === reading) readOpening(reading);
				});
				setBusy(0);
				await delay(retry, undefined, { signal: context.abortSignal });
				retry = Math.min(retry * 2, MAX_RETRY_MS);
				wake.resolve();
				continue;
			}
			retry = RETRY_MS;
			setBusy(pending ? 1 : 0);
		}
	} catch (error) {
		if (!context.abortSignal?.aborted) throw error;
	} finally {
		observation?.detach();
		await watch.stop();
	}
}
