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
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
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

export const RANGES = ["7d", "30d", "month", "all"] as const;
export const RangeSchema = oneOf(...RANGES);
export type Range = (typeof RANGES)[number];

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
	providers: arr(ProviderRowSchema),
	workspaces: arr(WorkspaceRowSchema),
	/** The most expensive sessions, at most `MAX_SESSION_ROWS`. */
	sessions: arr(SessionRowSchema),
	month: MonthSchema,
	trackingSince: str(),
});
export type Report = Static<typeof ReportSchema>;

export const MAX_SESSION_ROWS = 10;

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
