// Worker facet for `rcarmo.usage`: follows the usage ledgers Pi Roam keeps for every conversation of the session
// (main, forks and subagents) and sends the ones that changed to `SessionUsageFeed` on the server.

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
import {
	type ConversationId,
	type Cursor,
	type Harness,
	type Usage,
	UsageDoc,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Totals } from "./contract.ts";
import { type Counter, MAX_COUNTERS_PER_REPORT, SessionUsageFeed } from "./own.ts";
import { usagePlugin } from "./plugin.ts";

const SCAN_BATCH = 100;
const DEBOUNCE_MS = 250;
const RETRY_MS = 1_500;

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

async function readCounters(durable: Harness, context: Context): Promise<Counter[]> {
	const conversations: ConversationId[] = [];
	let cursor: Cursor | undefined;
	do {
		const page = await durable.commit((tx) => tx.scanConversations({}, SCAN_BATCH, cursor), context);
		conversations.push(...page.items.map((record) => record.id));
		cursor = page.next;
	} while (cursor !== undefined);

	const counters: Counter[] = [];
	for (const conversation of conversations) {
		const ledger = await durable.snapshot(UsageDoc, conversation, context);
		for (const [key, usage] of Object.entries(ledger?.models ?? {})) {
			// Keyed `<provider>/<model id>`; a model id may hold slashes of its own.
			const slash = key.indexOf("/");
			if (slash <= 0 || slash === key.length - 1) continue;
			counters.push({
				id: `${conversation}:models:${key}`,
				provider: key.slice(0, slash),
				model: key.slice(slash + 1),
				usage: toTotals(usage),
			});
		}
		for (const [tool, usage] of Object.entries(ledger?.tools ?? {})) {
			counters.push({ id: `${conversation}:tools:${tool}`, provider: "", model: tool, usage: toTotals(usage) });
		}
	}
	return counters;
}

export default defineFacet((host) => {
	contribute(host, usagePlugin.id("reporter"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);
		self.onLive(async (ctx) => {
			const feed = runtime.value.host.hold(SessionUsageFeed, {}, ctx);
			try {
				await follow(feed, harness, (count) => busy.set(count), ctx);
			} finally {
				feed.release();
			}
		});
	});
});

async function follow(
	feed: Reference<typeof SessionUsageFeed>,
	harness: RegistryValue<OpenHarness | undefined>,
	setBusy: (count: number) => void,
	context: Context,
): Promise<void> {
	let wake = Promise.withResolvers<void>();
	let durable: Harness | undefined;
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

	const readOpening = (from: Harness) => {
		opening = readCounters(from, context);
		opening.catch(() => {}); // awaited, and retried, by the loop below
	};

	const attach = (open: OpenHarness | undefined) => {
		const next = open === undefined || open.closing ? undefined : open.durable;
		if (next === durable) return;
		observation?.detach();
		observation = undefined;
		durable = next;
		opening = undefined;
		sent = new Map();
		if (next === undefined) return;
		observation = next.observeCommits({
			advance: ({ changes }) => {
				if (changes.some((change) => change.type === "document")) trigger();
			},
			end: () => {},
		});
		readOpening(next);
		trigger();
	};

	const send = async (counters: readonly Counter[], isOpening: boolean) => {
		const changed = counters.filter((counter) => sent.get(counter.id) !== JSON.stringify(counter.usage));
		const acknowledged = sent;
		for (let start = 0; start < changed.length; start += MAX_COUNTERS_PER_REPORT) {
			const batch = changed.slice(start, start + MAX_COUNTERS_PER_REPORT);
			await feed.record({ opening: isOpening, counters: batch }, context);
			for (const counter of batch) acknowledged.set(counter.id, JSON.stringify(counter.usage));
		}
	};

	const watch = await harness.watch(context);
	try {
		watch.start(async () => attach(harness.value));
		attach(harness.value);
		for (;;) {
			await awaitWithContext(wake.promise, context);
			await delay(DEBOUNCE_MS, undefined, { signal: context.abortSignal });
			wake = Promise.withResolvers<void>();
			pending = false;
			const reading = durable;
			try {
				if (reading !== undefined && opening !== undefined) {
					await send(await opening, true);
					if (durable !== reading) continue; // another harness opened, and woke this loop
					opening = undefined;
				}
				if (reading !== undefined) await send(await readCounters(reading, context), false);
			} catch (error) {
				if (context.abortSignal?.aborted) return;
				if (durable !== reading) continue;
				reportError("usage: recording session usage", error, context);
				opening?.catch(() => {
					if (reading !== undefined && durable === reading) readOpening(reading);
				});
				setBusy(0);
				await delay(RETRY_MS, undefined, { signal: context.abortSignal });
				wake.resolve();
				continue;
			}
			setBusy(pending ? 1 : 0);
		}
	} catch (error) {
		if (!context.abortSignal?.aborted) throw error;
	} finally {
		observation?.detach();
		await watch.stop();
	}
}
