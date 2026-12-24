// Shared wire contract and accounting helpers for `rcarmo.usage`.

import {
	arr,
	bool,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { usagePlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The Usage app (`rcarmo.usage.app`). */
export const UsageApp = usagePlugin.app("app");

export const MAX_BUDGET_USD = 1_000_000;

const Amount = num({ min: 0, max: Number.MAX_SAFE_INTEGER });

/** Token counts and the API-equivalent USD cost Pi Roam recorded for them. */
export const TotalsSchema = obj({
	input: Amount,
	output: Amount,
	cacheRead: Amount,
	cacheWrite: Amount,
	reasoning: Amount,
	total: Amount,
	cost: Amount,
});

export type Totals = Static<typeof TotalsSchema>;

export const TOTAL_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "reasoning", "total", "cost"] as const;

export const RANGES = ["today", "7d", "30d", "month", "all"] as const;
export const RangeSchema = oneOf(...RANGES);
export type Range = (typeof RANGES)[number];

/** Why a request found less of its prompt cached than the one before it left there. */
export const REBILL_CAUSES = ["model", "idle", "prompt", "unknown"] as const;
export type RebillCause = (typeof REBILL_CAUSES)[number];

/** One prompt-cache miss: prompt tokens the previous request had cached and this one paid for again. */
export const RebillSchema = obj({
	/** `<conversation>:<entry>`, unique in the session. */
	id: str({ min: 1, max: 256 }),
	/** When the request started, in milliseconds since 1970. */
	at: num({ min: 0, max: Number.MAX_SAFE_INTEGER }),
	provider: str({ max: 256 }),
	model: str({ min: 1, max: 512 }),
	tokens: Amount,
	/** What those tokens cost this time. */
	cost: Amount,
	cause: oneOf(...REBILL_CAUSES),
	/** Milliseconds since the previous request. */
	gap: num({ min: 0, max: Number.MAX_SAFE_INTEGER }),
});
export type Rebill = Static<typeof RebillSchema>;

export const RebilledSchema = obj({ times: int({ min: 0 }), tokens: Amount, cost: Amount });
export type Rebilled = Static<typeof RebilledSchema>;

/** One bar of the spend chart: a local calendar day (`YYYY-MM-DD`) or month (`YYYY-MM`). */
export const BucketSchema = obj({ start: str(), cost: Amount, tokens: Amount });
export type Bucket = Static<typeof BucketSchema>;

export const ModelRowSchema = obj({ model: str(), totals: TotalsSchema });

/** One model provider, or the model-calling tools whose usage names no provider (`provider` `""`). */
export const ProviderRowSchema = obj({
	provider: str(),
	kind: str(),
	name: str(),
	totals: TotalsSchema,
	models: arr(ModelRowSchema),
});
export type ProviderRow = Static<typeof ProviderRowSchema>;

/** One workspace with everything below it, in tree order: a row follows its parent, the most expensive sibling first. */
export const WorkspaceRowSchema = obj({
	workspace: str(),
	kind: str(),
	name: str(),
	depth: int({ min: 0 }),
	sessions: int({ min: 0 }),
	exists: bool(),
	totals: TotalsSchema,
});
export type WorkspaceRow = Static<typeof WorkspaceRowSchema>;

export const SessionRowSchema = obj({
	session: str(),
	name: str(),
	place: obj({ kind: str(), name: str() }),
	exists: bool(),
	totals: TotalsSchema,
});
export type SessionRow = Static<typeof SessionRowSchema>;

/** The current calendar month against the budget, whatever range the rest of the report covers. */
export const MonthSchema = obj({
	month: str(),
	daysInMonth: int({ min: 28, max: 31 }),
	/** Cost of each day from the 1st up to today. */
	days: arr(Amount),
	spent: Amount,
	/** Spend at the end of the month at the average daily rate so far. */
	projected: Amount,
	budget: union([Amount, nul()]),
});
export type Month = Static<typeof MonthSchema>;

export const ReportSchema = obj({
	range: RangeSchema,
	unit: oneOf("day", "month"),
	buckets: arr(BucketSchema),
	totals: TotalsSchema,
	/** Part of `totals` that was spent before tracking started, so it has no date (only in the `all` range). */
	undated: TotalsSchema,
	/** Prompt-cache misses, whole and by cause (the dearest first). */
	rebilled: RebilledSchema,
	causes: arr(obj({ cause: oneOf(...REBILL_CAUSES), rebilled: RebilledSchema })),
	providers: arr(ProviderRowSchema),
	workspaces: arr(WorkspaceRowSchema),
	/** The most expensive sessions, at most `MAX_SESSION_ROWS`. */
	sessions: arr(SessionRowSchema),
	month: MonthSchema,
	trackingSince: str(),
});
export type Report = Static<typeof ReportSchema>;

export const MAX_SESSION_ROWS = 10;

/** One session's usage, for the people who can open the session. */
export const SessionReportSchema = obj({
	range: RangeSchema,
	totals: TotalsSchema,
	undated: TotalsSchema,
	rebilled: RebilledSchema,
	/** The latest misses, newest first, at most `MAX_REBILL_ROWS`. */
	rebills: arr(RebillSchema),
	providers: arr(ProviderRowSchema),
	trackingSince: str(),
});
export type SessionReport = Static<typeof SessionReportSchema>;

export const MAX_REBILL_ROWS = 20;

export function emptyTotals(): Totals {
	return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0, cost: 0 };
}

export function addTotals(target: Totals, more: Totals): Totals {
	for (const field of TOTAL_FIELDS) target[field] += more[field];
	return target;
}

/** Share of prompt tokens served from the provider's cache (0 to 1); `undefined` when no prompt was sent. */
export function cacheHitRate(totals: Pick<Totals, "input" | "cacheRead" | "cacheWrite">): number | undefined {
	const prompt = totals.input + totals.cacheRead + totals.cacheWrite;
	return prompt > 0 ? totals.cacheRead / prompt : undefined;
}

/** One session's usage, behind the Usage pane beside its transcript. */
export const SessionUsage = usagePlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { revision: int({ min: 0 }) },
	methods: { report: method(obj({ range: RangeSchema }), SessionReportSchema) },
});

/** The ledger tools' switches, in the order Settings shows them. */
export const LEDGER_SWITCHES = ["read"] as const;

/** Whether a session's agents can read the usage ledger (`rcarmo__usage__ledger__read`). One is seeded in Global. */
export const LedgerKind = usagePlugin.thing("ledger", toolSwitches(LEDGER_SWITCHES, "Usage ledger"));

/** Owner-only remote contract behind the Usage app. */
export const UsageReports = usagePlugin.remote("reports", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/** Rises whenever recorded usage or the budget changes, so an open app reads its report again. */
		revision: int({ min: 0 }),
	},
	methods: {
		report: method(obj({ range: RangeSchema }), ReportSchema),
		/** Sets the monthly budget in USD; `null` removes it. */
		setBudget: method(obj({ monthly: union([num({ min: 0.01, max: MAX_BUDGET_USD }), nul()]) }), nul()),
	},
});
