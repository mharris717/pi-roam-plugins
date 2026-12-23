// Worker facet for `rcarmo.telemetry`: observes committed `UsageDoc` ledgers across all conversations
// (main, branches/forks, and subagents) plus model-tool calls (`classify` / `generate-images`),
// forwarding cumulative counters and enablement baselines to `SessionTelemetryFeed` on the server.

import { setTimeout as delay } from "node:timers/promises";
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	type KindName,
	type Reference,
	type RegistryValue,
	reportError,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	type Cursor,
	defineDoc,
	defineExtension,
	type Harness,
	hook,
	type JsonObject,
	ToolTask,
	type Usage,
	UsageDoc,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	type Holding,
	type OpenHarness,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { TokenUsage } from "./contract.ts";
import { SessionTelemetryFeed, type WorkerCounter } from "./own.ts";
import { telemetryPlugin } from "./plugin.ts";

type StoredUsage = {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
	reasoning?: number;
	cacheWrite1h?: number;
	cost: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		total: number;
	};
};

type ModelToolUsageState = {
	models: Record<string, StoredUsage>;
	byTool: Record<string, StoredUsage>;
	calls: Record<string, true>;
};

/**
 * Conversation-scoped model-tool ledger (`fork: "initial"` so forks start empty and never double-count parent calls).
 * Preserves the concrete `provider/model` identity of `classify` and `generate-images` calls that `UsageDoc.tools`
 * otherwise groups only by tool name.
 */
export const ModelToolUsageDoc = defineDoc<ModelToolUsageState>({
	kind: "rcarmo.telemetry.model-tool-usage",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => false,
	initial: () => ({ models: {}, byTool: {}, calls: {} }),
});

const USAGE_NUMBER_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const;
const COST_NUMBER_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "total"] as const;
const SCAN_BATCH = 100;
const DEBOUNCE_MS = 250;
const RETRY_MS = 1_500;
const MAX_TRACKED_TOOL_CALLS = 256;

function addIntoStoredUsage(target: StoredUsage, usage: Usage): void {
	for (const key of USAGE_NUMBER_FIELDS) {
		target[key] += usage[key];
	}
	for (const key of COST_NUMBER_FIELDS) {
		target.cost[key] += usage.cost[key];
	}
	if (usage.reasoning !== undefined) {
		target.reasoning = (target.reasoning ?? 0) + usage.reasoning;
	}
	if (usage.cacheWrite1h !== undefined) {
		target.cacheWrite1h = (target.cacheWrite1h ?? 0) + usage.cacheWrite1h;
	}
}

function emptyStoredUsage(): StoredUsage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function toTokenUsage(usage: Usage | StoredUsage): TokenUsage {
	return {
		input: Math.max(0, usage.input),
		output: Math.max(0, usage.output),
		cache_read: Math.max(0, usage.cacheRead),
		cache_write: Math.max(0, usage.cacheWrite),
		...(usage.reasoning !== undefined ? { reasoning: Math.max(0, usage.reasoning) } : {}),
		...(usage.cacheWrite1h !== undefined ? { cache_write_1h: Math.max(0, usage.cacheWrite1h) } : {}),
		total: Math.max(0, usage.totalTokens),
		cost: Math.max(0, usage.cost.total),
	};
}

function extractToolModelIdentity(
	args: JsonObject,
	structuredOutput: unknown,
): { provider: string; model: string } | undefined {
	if (typeof args.provider === "string" && typeof args.model === "string" && args.provider && args.model) {
		return { provider: args.provider, model: args.model };
	}
	if (
		structuredOutput !== null &&
		typeof structuredOutput === "object" &&
		!Array.isArray(structuredOutput) &&
		typeof (structuredOutput as Record<string, unknown>).provider === "string" &&
		typeof (structuredOutput as Record<string, unknown>).model === "string"
	) {
		const out = structuredOutput as { provider: string; model: string };
		if (out.provider && out.model) return { provider: out.provider, model: out.model };
	}
	return undefined;
}

function heldKindsMap(holding: Holding | undefined | null): ReadonlyMap<string, KindName> {
	const map = new Map<string, KindName>();
	if (!holding) return map;
	for (const list of holding.things.values()) {
		for (const item of list) {
			map.set(item.thing, item.kind);
		}
	}
	return map;
}

async function readHarnessCounters(
	durable: Harness,
	kinds: ReadonlyMap<string, KindName>,
	context: Context,
): Promise<WorkerCounter[]> {
	const conversationIds: ConversationId[] = [];
	let cursor: Cursor | undefined;
	do {
		const page = await durable.commit((tx) => tx.scanConversations({}, SCAN_BATCH, cursor), context);
		for (const rec of page.items) {
			conversationIds.push(rec.id);
		}
		cursor = page.next;
	} while (cursor !== undefined);

	const counters: WorkerCounter[] = [];
	for (const convId of conversationIds) {
		const usageDoc = await durable.snapshot(UsageDoc, convId, context);
		const modelToolsDoc = await durable.snapshot(ModelToolUsageDoc, convId, context);

		const pushModelBucket = (
			bucket: "models" | "model-tools",
			records: Readonly<Record<string, Usage | StoredUsage>> | undefined,
		) => {
			if (!records) return;
			for (const [key, val] of Object.entries(records)) {
				const sep = key.indexOf("/");
				if (sep <= 0 || sep === key.length - 1) continue;
				const providerRef = key.slice(0, sep);
				const model = key.slice(sep + 1);
				const kind = kinds.get(providerRef);
				counters.push({
					id: `${String(convId)}:${bucket}:${key}`,
					providerRef,
					...(kind !== undefined ? { providerKind: kind } : {}),
					model,
					usage: toTokenUsage(val),
				});
			}
		};

		pushModelBucket("models", usageDoc?.models);
		pushModelBucket("model-tools", modelToolsDoc?.models);

		if (usageDoc?.tools) {
			for (const [toolName, toolUsage] of Object.entries(usageDoc.tools)) {
				const attributed = modelToolsDoc?.byTool[toolName];
				const input = Math.max(0, toolUsage.input - (attributed?.input ?? 0));
				const output = Math.max(0, toolUsage.output - (attributed?.output ?? 0));
				const cacheRead = Math.max(0, toolUsage.cacheRead - (attributed?.cacheRead ?? 0));
				const cacheWrite = Math.max(0, toolUsage.cacheWrite - (attributed?.cacheWrite ?? 0));
				const total = Math.max(0, toolUsage.totalTokens - (attributed?.totalTokens ?? 0));
				const cost = Math.max(0, toolUsage.cost.total - (attributed?.cost.total ?? 0));
				const reasoning =
					toolUsage.reasoning !== undefined
						? Math.max(0, toolUsage.reasoning - (attributed?.reasoning ?? 0))
						: undefined;
				if (input > 0 || output > 0 || cacheRead > 0 || cacheWrite > 0 || total > 0 || cost > 0) {
					counters.push({
						id: `${String(convId)}:tools:${toolName}`,
						providerRef: "unattributed",
						model: toolName,
						usage: {
							input,
							output,
							cache_read: cacheRead,
							cache_write: cacheWrite,
							...(reasoning !== undefined ? { reasoning } : {}),
							total,
							cost,
						},
					});
				}
			}
		}
	}

	return counters;
}

export default defineFacet((host) => {
	contribute(host, telemetryPlugin.id("model-tool-attribution"), (self) => {
		const harness = self.registry(SessionHarness);
		const extension = defineExtension({
			name: telemetryPlugin.id("model-tools"),
			hooks: [
				hook(ToolTask, {
					afterTool(call, result, api) {
						const usage = result.usage;
						if (usage === undefined) return undefined;
						const identity = extractToolModelIdentity(call.arguments, result.structuredOutput);
						if (!identity) return undefined;
						const open = harness.value;
						if (!open || open.closing) return undefined;
						const callKey = `${String(api.taskId)}:${call.id}`;
						const convId = api.conversationId;
						const durable = open.durable;
						void durable
							.commit(async (tx) => {
								const state = await tx.doc(ModelToolUsageDoc, convId);
								if (Object.hasOwn(state.calls, callKey)) return;
								const modelKey = `${identity.provider}/${identity.model}`;
								const modelSlot = state.models[modelKey] ?? emptyStoredUsage();
								addIntoStoredUsage(modelSlot, usage);
								state.models[modelKey] = modelSlot;

								const toolSlot = state.byTool[call.name] ?? emptyStoredUsage();
								addIntoStoredUsage(toolSlot, usage);
								state.byTool[call.name] = toolSlot;

								const trackedKeys = Object.keys(state.calls);
								while (trackedKeys.length >= MAX_TRACKED_TOOL_CALLS) {
									const oldest = trackedKeys.shift();
									if (oldest !== undefined) delete state.calls[oldest];
								}
								state.calls[callKey] = true;
							}, BACKGROUND_CONTEXT)
							.catch((err: unknown) => {
								reportError("telemetry: recording model-tool usage", err, BACKGROUND_CONTEXT);
							});
						return undefined;
					},
				}),
			],
		});
		self.contribute(HarnessPlugins, [extension]);
	});

	contribute(host, telemetryPlugin.id("reporter"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const held = self.registry(HeldThings);
		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);

		self.onLive(async (ctx) => {
			const feed = runtime.value.host.hold(SessionTelemetryFeed, {}, ctx);
			try {
				await runReporter(feed, harness, held, (n) => busy.set(n), ctx);
			} finally {
				feed.release();
			}
		});
	});
});

type WakeKind = "immediate" | "debounced" | "retry";

async function runReporter(
	feed: Reference<typeof SessionTelemetryFeed>,
	harness: RegistryValue<OpenHarness | undefined>,
	held: RegistryValue<Holding | undefined | null>,
	setBusy: (n: number) => void,
	context: Context,
): Promise<void> {
	let wake = Promise.withResolvers<WakeKind>();
	let dirty = false;
	let pendingMode: WakeKind = "immediate";
	let observation: { detach(): void } | undefined;
	let attachedDurable: Harness | undefined;
	let baselinePromise: Promise<WorkerCounter[]> | undefined;
	let baselineEpoch = -1;

	const trigger = (mode: WakeKind) => {
		dirty = true;
		if (mode === "immediate" || pendingMode !== "immediate") {
			pendingMode = mode;
		}
		wake.resolve(pendingMode);
	};

	const captureBaseline = (durable: Harness, epoch: number) => {
		baselineEpoch = epoch;
		baselinePromise = readHarnessCounters(durable, heldKindsMap(held.value), context).catch(() => []);
	};

	const attach = (open: OpenHarness | undefined) => {
		observation?.detach();
		observation = undefined;
		attachedDurable = open?.durable;
		if (!open || open.closing) return;
		const currentEpoch = feed.state.value.kind === "live" ? feed.epoch.value : -1;
		captureBaseline(open.durable, currentEpoch);
		observation = open.durable.observeCommits({
			advance: ({ changes }) => {
				for (const change of changes) {
					if (change.type === "conversation" || change.type === "document") {
						trigger("debounced");
						return;
					}
				}
			},
			end: () => {},
		});
		trigger("immediate");
	};

	const stops: (() => Promise<unknown>)[] = [];
	try {
		const openedWatch = await harness.watch(context);
		stops.push(() => openedWatch.stop());
		openedWatch.start(async () => attach(harness.value));
		attach(harness.value);

		const stateWatch = await feed.state.watch(context);
		stops.push(() => stateWatch.stop());
		stateWatch.start(async (call) => {
			if (call.kind === "value" && call.value.kind === "live") {
				trigger("immediate");
			}
		});

		const enabledWatch = await feed.enabled.watch(context);
		stops.push(() => enabledWatch.stop());
		enabledWatch.start(async () => trigger("immediate"));

		const epochWatch = await feed.epoch.watch(context);
		stops.push(() => epochWatch.stop());
		epochWatch.start(async (call) => {
			if (call.kind === "value" && attachedDurable && call.value !== baselineEpoch) {
				captureBaseline(attachedDurable, call.value);
				trigger("immediate");
			}
		});

		for (;;) {
			const mode = await awaitWithContext(wake.promise, context);
			wake = Promise.withResolvers<WakeKind>();
			pendingMode = "debounced";

			if (mode === "debounced" || mode === "retry") {
				const waitMs = mode === "retry" ? RETRY_MS : DEBOUNCE_MS;
				const timer = withCancel(context);
				try {
					await delay(waitMs, undefined, { signal: timer.context.abortSignal });
				} finally {
					timer.cancel();
				}
			}

			if (!dirty) continue;
			const open = harness.value;
			if (feed.state.value.kind !== "live" || !feed.enabled.value || !open || open.closing) {
				dirty = false;
				continue;
			}

			dirty = false;
			setBusy(1);
			try {
				const epoch = feed.epoch.value;
				if (baselineEpoch !== epoch || !baselinePromise) {
					captureBaseline(open.durable, epoch);
				}
				const baseline = await (baselinePromise ?? Promise.resolve([]));
				const current = await readHarnessCounters(open.durable, heldKindsMap(held.value), context);
				await feed.report({ epoch, baseline, current }, context);
				if (baselineEpoch === epoch) {
					// Advance the local baseline to the last acknowledged snapshot so that if the server
					// later evicts idle deduplication rows (30-day TTL or LRU), the next report re-seeds cleanly.
					baselinePromise = Promise.resolve(current);
				}
			} catch (error) {
				if (context.abortSignal?.aborted) return;
				dirty = true;
				trigger("retry");
				reportError("telemetry: reporting session usage", error, context);
			} finally {
				if (!context.abortSignal?.aborted) setBusy(0);
			}
		}
	} catch (error) {
		if (!context.abortSignal?.aborted) throw error;
	} finally {
		observation?.detach();
		await Promise.all(stops.map((stop) => stop()));
	}
}
