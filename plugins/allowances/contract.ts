// Shared wire contract, data schemas, and personal preferences for `rcarmo.allowances`.

import {
	arr,
	bool,
	int,
	KindName,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { allowancesPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";
export {
	estimatedTimeToHitLimitSeconds,
	monthlyDurationSeconds,
	type PacedUsageWindow,
	parseSubscriptionUsageDate,
	selectPacingWindow,
	type UsageWindowTiming,
	usageWindowTiming,
} from "./window-math.ts";

export const ALLOWANCE_PROVIDERS = [
	"github-copilot",
	"openai-codex",
	"openai",
	"anthropic",
	"xai",
	"radius",
	"opencode-go",
	"openrouter",
	"deepseek",
	"moonshotai",
	"moonshotai-cn",
] as const;

export const AllowanceProvider = oneOf(...ALLOWANCE_PROVIDERS);
export type AllowanceProvider = Static<typeof AllowanceProvider>;

export function isAllowanceProvider(value: string): value is AllowanceProvider {
	return (ALLOWANCE_PROVIDERS as readonly string[]).includes(value);
}

export const ReportedAllowanceSchema = obj({
	quotaId: str(),
	sourceQuotaId: union([str(), nul()]),
	label: str(),
	unit: oneOf("requests", "credits", "completions", "unknown"),
	selected: bool(),
	entitlement: union([num(), nul()]),
	remaining: union([num(), nul()]),
	remainingPercent: union([num(), nul()]),
	remainingPercentSource: oneOf("reported", "quantity-estimate", "unknown"),
	unlimited: bool(),
	overageCount: union([num(), nul()]),
	overagePermitted: union([bool(), nul()]),
	creditsUsed: union([num(), nul()]),
	resetsAt: union([str(), nul()]),
});

export type ReportedAllowance = Static<typeof ReportedAllowanceSchema>;

export const UsageWindowSchema = obj({
	periodBasis: opt(lit("calendar-month-estimate")),
	limitName: str(),
	meteredFeature: union([str(), nul()]),
	kind: oneOf("primary", "secondary"),
	usedPercent: num(),
	durationSeconds: union([num(), nul()]),
	resetsAt: union([str(), nul()]),
	limitReached: opt(bool()),
});

export type UsageWindow = Static<typeof UsageWindowSchema>;

export const SubscriptionUsageSchema = obj({
	plan: union([str(), nul()]),
	checkedAt: str(),
	allowed: union([bool(), nul()]),
	limitReached: union([bool(), nul()]),
	credits: opt(obj({ unlimited: bool(), balance: union([str(), nul()]) })),
	resets: opt(obj({ available: int({ min: 0 }) })),
	balance: opt(obj({ currency: str(), available: num(), monthSpend: union([num(), nul()]) })),
	details: opt(arr(obj({ label: str(), value: str() }))),
	allowances: opt(arr(ReportedAllowanceSchema)),
	windows: arr(UsageWindowSchema),
});

export type SubscriptionUsage = Static<typeof SubscriptionUsageSchema>;

export const AllowanceAccountSchema = obj({
	providerId: ProviderId,
	thingKind: opt(KindName),
	accountName: str(),
	provider: AllowanceProvider,
	usage: union([SubscriptionUsageSchema, nul()]),
	stale: bool(),
	error: union([str(), nul()]),
});

export type AllowanceAccount = Static<typeof AllowanceAccountSchema>;

/** Controls whether the fixed Allowances pane appears at the bottom of the Coding sidebar. */
export const RailPanelPreference = allowancesPlugin.preference<boolean>("rail-panel", {
	version: 1,
	schema: bool(),
	default: true,
});

/** Owner-only remote contract querying cached subscription & credit allowances on the server. */
export const Allowances = allowancesPlugin.remote("allowances", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		list: method(
			obj({
				refresh: opt(bool()),
				providerId: opt(ProviderId),
			}),
			obj({ accounts: arr(AllowanceAccountSchema) }),
		),
	},
});
