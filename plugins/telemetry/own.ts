// Internal worker-to-server wire contract for `rcarmo.telemetry`.
// Not exported from `package.json`: only `rcarmo.telemetry`'s worker and server facets import it.

import { arr, bool, int, method, nul, obj, opt, Server, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { TokenUsageSchema } from "./contract.ts";
import { telemetryPlugin } from "./plugin.ts";

/** Cumulative usage counter for one physical conversation bucket on a session worker. */
export const WorkerCounterSchema = obj({
	id: str({ min: 1, max: 512 }),
	providerRef: str({ min: 1, max: 256 }),
	providerKind: opt(str({ max: 128 })),
	providerName: opt(str({ max: 200 })),
	model: str({ min: 1, max: 256 }),
	usage: TokenUsageSchema,
});

export type WorkerCounter = Static<typeof WorkerCounterSchema>;

export const WorkerReportArgsSchema = obj({
	epoch: int({ min: 0 }),
	baseline: arr(WorkerCounterSchema, { max: 2048 }),
	current: arr(WorkerCounterSchema, { max: 2048 }),
});

export type WorkerReportArgs = Static<typeof WorkerReportArgsSchema>;

/**
 * Admitted exclusively to session workers (`principal.kind === "worker"`), carrying the worker's own `session` id from
 * its authenticated principal rather than caller input.
 */
export const SessionTelemetryFeed = telemetryPlugin.remote("session-feed", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {
		enabled: bool(),
		epoch: int({ min: 0 }),
	},
	methods: {
		report: method(WorkerReportArgsSchema, nul()),
	},
});
