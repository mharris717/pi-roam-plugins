// Worker facet for `rcarmo.plan`: gives the session's main conversation the plan tools, each while its switch is on, and
// the plan itself, in its conversation, for as long as it can read it.

import { contribute, defineFacet, type Reference, until } from "@earendil-works/pi-roam/v1";
import { defineExtension, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	SessionHarness,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { PLAN_SWITCHES, PlanToolsKind, SessionPlan } from "./contract.ts";
import { planHook, whileLoading } from "./plan-context.ts";
import { PlanSeen } from "./plan-seen.ts";
import { PLAN_DESCRIPTION, PLAN_INSTRUCTIONS, planTools } from "./plan-tools.ts";
import { planPlugin } from "./plugin.ts";
import { planTool } from "./tool-names.ts";

/** The tools that read the plan: with one of them, the agent is told it too. */
const READS: readonly string[] = [planTool("read"), planTool("get")];

export default defineFacet((host) => {
	contribute(host, planPlugin.id("agent"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const seen = new PlanSeen();
		let held: Reference<typeof SessionPlan> | undefined;
		self.onLive(async (ctx) => {
			const reference = runtime.value.host.hold(SessionPlan, { session: runtime.value.session }, ctx);
			held = reference;
			try {
				await new Promise<void>((resolve) => {
					if (ctx.abortSignal?.aborted) resolve();
					else ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
				});
			} finally {
				if (held === reference) held = undefined;
				reference.release();
			}
		});

		self.contribute(HarnessPlugins, [
			defineExtension({
				name: planPlugin.id("context"),
				hooks: [
					planHook({
						harness: () => harness.value?.durable,
						// Both reads switched off, hidden here, or a subagent (the tools are the main conversation's): no plan.
						reads: async (api, context) =>
							(await api.agent(context)).callable.some(({ name }) => READS.includes(name)),
						plan: async (from, context) => {
							const reference = held;
							if (reference === undefined) return undefined;
							const loading = whileLoading(context);
							try {
								await until(reference.state, ({ kind }) => kind !== "loading", loading);
								if (reference.state.value.kind !== "live") return undefined;
								// The agent's own change may reach this copy a moment after its answer.
								return await until(reference.plan, ({ revision }) => revision >= from, loading);
							} catch {
								// Too late, or cancelled: the next request tells it.
								return undefined;
							}
						},
						seen,
					}),
				],
			}),
		]);

		switchedTools(
			self,
			PlanToolsKind,
			planTools(() => runtime.value.session, seen),
		);
		switchesTools(self, PlanToolsKind, {
			description: PLAN_DESCRIPTION,
			instructions: PLAN_INSTRUCTIONS,
			names: PLAN_SWITCHES,
			seed: "Plan",
			scope: "main",
		});
	});
});
