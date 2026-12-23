// Internal worker-to-server wire contract for `rcarmo.usage`.
// Not exported from `package.json`: only `rcarmo.usage`'s worker and server facets import it.

import {
	arr,
	bool,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { RangeSchema, RebilledSchema, RebillSchema, TotalsSchema } from "./contract.ts";
import { usagePlugin } from "./plugin.ts";

/** Cumulative usage of one conversation with one model, or by one tool (`provider` `""`). */
export const CounterSchema = obj({
	id: str({ min: 1, max: 1024 }),
	provider: str({ max: 256 }),
	model: str({ min: 1, max: 512 }),
	usage: TotalsSchema,
	/** What the conversation's dated answers add up to per day; the rest of `usage` has no date of its own. */
	days: opt(arr(obj({ day: str({ min: 10, max: 10 }), usage: TotalsSchema }), { max: 4_000 })),
});

export type Counter = Static<typeof CounterSchema>;

export const MAX_COUNTERS_PER_REPORT = 500;
export const MAX_REBILLS_PER_REPORT = 500;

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
		record: method(
			obj({
				opening: bool(),
				counters: arr(CounterSchema, { max: MAX_COUNTERS_PER_REPORT }),
				rebills: arr(RebillSchema, { max: MAX_REBILLS_PER_REPORT }),
			}),
			nul(),
		),
	},
});

export const LedgerScope = oneOf("session", "visible");
export type LedgerScope = Static<typeof LedgerScope>;

const Share = opt(num({ min: 0, max: 1 }));

/** What `rcarmo__usage__ledger__read` answers. */
export const LedgerAnswer = obj({
	range: RangeSchema,
	totals: TotalsSchema,
	cacheHitRate: Share,
	rebilled: RebilledSchema,
	providers: arr(
		obj({
			provider: str(),
			totals: TotalsSchema,
			cacheHitRate: Share,
			models: arr(obj({ model: str(), totals: TotalsSchema, cacheHitRate: Share })),
		}),
	),
	sessions: arr(obj({ session: str(), name: str(), totals: TotalsSchema, cacheHitRate: Share })),
	trackingSince: str(),
});
export type LedgerAnswer = Static<typeof LedgerAnswer>;

/** The ledger as a session's agents may read it: admitted to session workers only. */
export const AgentLedger = usagePlugin.remote("agent-ledger", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: { read: method(obj({ range: RangeSchema, scope: LedgerScope }), LedgerAnswer) },
});
