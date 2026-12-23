// The plans on the server, one row per session, for this plugin's server code only: it checks no caller.

import {
	eq,
	type FacetHost,
	int,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { changed, NEW_PLAN, planOf } from "./changes.ts";
import { Plan, PlanChange } from "./contract.ts";
import { planPlugin } from "./plugin.ts";

/** Each session's plan, once something was written. */
const Plans = planPlugin.table("plans", {
	version: 1,
	columns: { session: SessionId, revision: int(), markdown: str() },
	key: ["session"],
});

export const PlanStore = planPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Session `session`'s plan, live (no row: never written). */
		plans: queries(Plan, { ofSession: obj({ session: SessionId }) }),
		/** Session `session`'s plan now. */
		read: method(obj({ session: SessionId }), Plan),
		change: method(obj({ session: SessionId, change: PlanChange }), Plan),
		/** Forgets a session removed for good. Safe to repeat. */
		forget: method(obj({ session: SessionId })),
	},
});

/** Serves `PlanStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PlanStore, (_params, self) => {
		const plans = self.table(Plans);
		return {
			plans: self.queries(
				plans,
				{ map: planOf },
				{
					ofSession: ({ session }: { session: SessionId }) =>
						query(Plans).where((row) => eq(row.session, session)),
				},
			),
			read: ({ session }, ctx) => self.tx(async (tx) => planOf((await tx.get(plans, { session })) ?? NEW_PLAN), ctx),
			// Made on the plan as stored at the commit, so changes made at once all hold.
			change: ({ session, change }, ctx) =>
				self.tx(async (tx) => {
					const from = (await tx.get(plans, { session })) ?? NEW_PLAN;
					const to = changed(from, change);
					if (to !== from) tx.put(plans, { session, revision: to.revision, markdown: to.markdown });
					return planOf(to);
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(plans, { session });
					return null;
				}, ctx),
		};
	});
}
