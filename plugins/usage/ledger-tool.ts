// The agents' ledger tool (`rcarmo__usage__ledger__read`), behind code mode in the ledger kind's namespace. It only reads
// what is recorded already: it never asks a model or a provider for anything.

import { agentTool, type Context, described, obj, opt } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { LedgerKind, RangeSchema } from "./contract.ts";
import { AgentLedger, LedgerAnswer, LedgerScope } from "./own.ts";

/** The namespace's one line in every request's `codemode` section. */
export const LEDGER_DESCRIPTION = "Recorded token usage, cost and prompt-cache misses of sessions.";

/** How to read the answers, on demand (`api("rcarmo__usage__ledger")`). */
export const LEDGER_INSTRUCTIONS =
	"Costs are API-equivalent USD at catalogue prices; a model without a price costs 0. Prompt tokens are input + " +
	"cacheRead + cacheWrite, and cacheHitRate is cacheRead's share of them. `rebilled` counts requests that paid again " +
	"for prompt tokens the request before had cached.";

/** `flush` sends what this session has not reported yet, so the answer has the request that asks. */
export function ledgerTool(flush: (context: Context) => Promise<void>) {
	return defineTool({
		name: agentTool(LedgerKind.name, "read"),
		description:
			"Reads recorded token usage and cost: totals, cache hit rate and cache misses, per provider and model, and " +
			"the most expensive sessions. Without arguments: this session, all time.",
		parameters: obj({
			range: opt(described(RangeSchema, "The period, in the server's days; `month` is the calendar month.")),
			scope: opt(described(LedgerScope, "`session`: this one; `visible`: every session you can see.")),
		}),
		structuredOutputSchema: LedgerAnswer,
		replay: "safe",
		execute: async ({ range = "all", scope = "session" }, _api, context) => {
			await flush(context);
			return answered(
				await chord(async (ctx) => (await ctx.get(AgentLedger, {})).read({ range, scope }, ctx), context),
			);
		},
	});
}
