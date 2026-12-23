// Server facet for `rcarmo.telemetry`: serves the owner-only `TelemetryAdmin` configuration & status contract
// and the worker-only `SessionTelemetryFeed` collector, resolving Pi Roam `ModelProvider` Thing IDs to vendor slugs.

import {
	allow,
	BACKGROUND_CONTEXT,
	constant,
	contribute,
	defineFacet,
	deny,
	type Host,
	type PiRoamPrincipal,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	DEFAULT_CARBON_PORT,
	DEFAULT_INTERVAL_MINUTES,
	DEFAULT_METRIC_PREFIX,
	graphiteSegment,
	TelemetryAdmin,
	type TelemetryStatus,
} from "./contract.ts";
import { SessionTelemetryFeed, type WorkerCounter } from "./own.ts";
import { telemetryPlugin } from "./plugin.ts";
import { providerSlugFromKind, TokenTelemetryService } from "./service.ts";

const INITIAL_STATUS: TelemetryStatus = {
	config: {
		enabled: false,
		host: "",
		port: DEFAULT_CARBON_PORT,
		prefix: DEFAULT_METRIC_PREFIX,
		instance: "piroam",
		intervalMinutes: DEFAULT_INTERVAL_MINUTES,
	},
	metricPrefix: `${DEFAULT_METRIC_PREFIX}.piroam.usage`,
	pendingSeries: 0,
	queuedBatches: 0,
	queuedBytes: 0,
	lastSuccess: null,
	lastError: null,
	droppedBatches: 0,
};

async function resolveProviderForCounter(serverHost: Host<PiRoamPrincipal>, counter: WorkerCounter): Promise<string> {
	if (counter.providerRef === "unattributed") return "unattributed";
	const fromWorker = providerSlugFromKind(counter.providerKind, counter.providerName);
	if (fromWorker) return fromWorker;

	const resolved = await serverHost
		.root(async (rootCtx) => {
			try {
				const things = await rootCtx.get(Things, {});
				const thing = counter.providerRef as ThingId;
				const kind = await things.kindOf({ thing }, rootCtx);
				if (!kind) return undefined;
				const name =
					kind === "pi.providers.compatible" || kind.endsWith(".faux")
						? ((await things.nameOf({ thing }, rootCtx)) ?? undefined)
						: undefined;
				return providerSlugFromKind(kind, name ?? counter.providerName);
			} catch {
				return undefined;
			}
		}, BACKGROUND_CONTEXT)
		.catch(() => undefined);

	return resolved ?? graphiteSegment(counter.providerRef);
}

export default defineFacet((host) => {
	let activeService: TokenTelemetryService | undefined;
	const statusCell = {
		current: INITIAL_STATUS,
		enabled: false,
		epoch: 0,
		listeners: new Set<() => void>(),
	};

	const refreshWatchables = async () => {
		if (!activeService) return;
		const [status, epoch] = await Promise.all([activeService.status(), activeService.epoch()]);
		statusCell.current = status;
		statusCell.enabled = status.config.enabled;
		statusCell.epoch = epoch;
		for (const notify of statusCell.listeners) notify();
	};

	contribute(host, telemetryPlugin.id("service"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.open(
			async () => {
				const { dataDir, machine } = runtime.value;
				const service = new TokenTelemetryService({
					dataDir,
					defaultInstance: machine.hostname,
					onChange: () => {
						void refreshWatchables().catch(() => {});
					},
				});
				activeService = service;
				await service.start();
				await refreshWatchables();
				return service;
			},
			async (service) => {
				if (activeService === service) activeService = undefined;
				await service.close();
			},
		);
	});

	host.serve(
		TelemetryAdmin,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const statusWatchable = self.writable(statusCell.current);
			const onUpdate = () => statusWatchable.set(statusCell.current);
			self.onLive(async (ctx) => {
				statusCell.listeners.add(onUpdate);
				statusWatchable.set(statusCell.current);
				try {
					await new Promise<void>((resolve) => {
						if (ctx.abortSignal?.aborted) {
							resolve();
							return;
						}
						ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
					});
				} finally {
					statusCell.listeners.delete(onUpdate);
				}
			});

			const requireService = (): TokenTelemetryService => {
				if (!activeService) {
					const { dataDir, machine } = runtime.value;
					activeService = new TokenTelemetryService({
						dataDir,
						defaultInstance: machine.hostname,
						onChange: () => {
							void refreshWatchables().catch(() => {});
						},
					});
				}
				return activeService;
			};

			return {
				status: self.derive([statusWatchable], ([value]) => value),
				configure: async (next) => {
					const status = await requireService().configure(next);
					await refreshWatchables();
					return status;
				},
				test: async (draft) => {
					await requireService().test(draft);
					return { ok: true };
				},
				flushNow: async () => {
					const svc = requireService();
					const flushedBatches = await svc.flush(true);
					const status = await svc.status();
					await refreshWatchables();
					return { flushedBatches, status };
				},
				discard: async ({ confirmed }) => {
					const status = await requireService().discard(confirmed);
					await refreshWatchables();
					return status;
				},
			};
		},
		{ admit: admitOwner },
	);

	host.serve(
		SessionTelemetryFeed,
		(_params, _principal, { session }, self) => {
			const runtime = self.registry(ServerRuntime);
			const enabledWatchable = self.writable(statusCell.enabled);
			const epochWatchable = self.writable(statusCell.epoch);
			const onUpdate = () => {
				enabledWatchable.set(statusCell.enabled);
				epochWatchable.set(statusCell.epoch);
			};
			self.onLive(async (ctx) => {
				statusCell.listeners.add(onUpdate);
				onUpdate();
				try {
					await new Promise<void>((resolve) => {
						if (ctx.abortSignal?.aborted) {
							resolve();
							return;
						}
						ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
					});
				} finally {
					statusCell.listeners.delete(onUpdate);
				}
			});

			return {
				enabled: self.derive([enabledWatchable], ([value]) => value),
				epoch: self.derive([epochWatchable], ([value]) => value),
				report: async (args) => {
					if (!activeService) return null;
					await activeService.ingestWorkerReport(session, args, (counter) =>
						resolveProviderForCounter(runtime.value.host, counter),
					);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("telemetry: session workers only"),
				),
		},
	);
});
