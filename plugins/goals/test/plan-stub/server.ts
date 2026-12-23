// Stands in for `rcarmo.plan` in the Goals tests: its published contract, over steps kept in memory that a test writes
// through `PlanWriter`.
import { allow, constant, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { PlanWriter } from "./contract.ts";
import { type PlanStep, SessionPlan } from "./plan-contract.ts";

export default defineFacet((host) => {
	// Outside the writer's object, which ends once nobody holds it.
	const written = new Map<string, PlanStep[]>();
	host.serve(PlanWriter, ({ session }, self) => {
		const kept = self.writable<PlanStep[]>(written.get(session) ?? []);
		return {
			steps: self.derive([kept], ([steps]) => steps),
			write: async ({ steps }) => {
				written.set(session, steps);
				kept.set(steps);
				return null;
			},
		};
	});
	host.serve(
		SessionPlan,
		({ session }, _principal, _admitted, self) => ({
			plan: self.derive([self.get(PlanWriter, { session }).steps], ([plan]) => ({
				revision: plan.length === 0 ? 0 : 1,
				markdown: "# Plan\n",
				explanation: "",
				plan,
			})),
			change: async () => {
				throw forbidden("the stand-in's plan is the test's");
			},
		}),
		{ admit: () => constant(allow({})) },
	);
});
