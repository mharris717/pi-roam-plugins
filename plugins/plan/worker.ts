// Worker facet for `rcarmo.plan`: gives the session's main conversation the plan tools, each while its switch is on, and
// the `plan` prompt section, for as long as it can read the plan.

import { contribute, defineFacet, type Reference } from "@earendil-works/pi-roam/v1";
import { defineExtension, section, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, shownText, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { PLAN_SWITCHES, PlanToolsKind, SessionPlan } from "./contract.ts";
import { planText } from "./plan-section.ts";
import { PLAN_DESCRIPTION, PLAN_INSTRUCTIONS, planTools } from "./plan-tools.ts";
import { planPlugin } from "./plugin.ts";
import { planTool } from "./tool-names.ts";

/** The tools that read the plan: with one of them, the agent is told it too. */
const READS: readonly string[] = [planTool("read"), planTool("get")];

export default defineFacet((host) => {
	contribute(host, planPlugin.id("agent"), (self) => {
		const runtime = self.registry(WorkerRuntime);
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
				sections: [
					section("plan", ({ agent, shown }) => {
						// Both reads switched off, hidden here, or a subagent (the tools are the main conversation's): no plan.
						if (!agent.callable.some(({ name }) => READS.includes(name))) return undefined;
						// Not there yet (a cold worker, a link coming back): the text shown last, so nothing is sent twice.
						if (held?.state.value.kind !== "live") return shownText(shown, "plan");
						return planText(held.plan.value);
					}),
				],
			}),
		]);

		switchedTools(
			self,
			PlanToolsKind,
			planTools(() => runtime.value.session),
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
