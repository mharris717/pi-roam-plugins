// Internal worker-to-server wire contract for `rcarmo.usage`.
// Not exported from `package.json`: only `rcarmo.usage`'s worker and server facets import it.

import { arr, bool, method, nul, obj, Server, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { TotalsSchema } from "./contract.ts";
import { usagePlugin } from "./plugin.ts";

/** Cumulative usage of one conversation with one model, or by one tool (`provider` `""`). */
export const CounterSchema = obj({
	id: str({ min: 1, max: 1024 }),
	provider: str({ max: 256 }),
	model: str({ min: 1, max: 512 }),
	usage: TotalsSchema,
});

export type Counter = Static<typeof CounterSchema>;

export const MAX_COUNTERS_PER_REPORT = 500;

/**
 * Admitted exclusively to session workers (`principal.kind === "worker"`), carrying the worker's own `session` id from
 * its authenticated principal rather than caller input.
 */
export const SessionUsageFeed = usagePlugin.remote("session-feed", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		/** `opening`: what the session's ledgers already held when its worker (or this plugin) started. */
		record: method(obj({ opening: bool(), counters: arr(CounterSchema, { max: MAX_COUNTERS_PER_REPORT }) }), nul()),
	},
});
