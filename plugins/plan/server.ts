// Server facet for `rcarmo.plan`: keeps one plan per session (`store.ts`), serves it live to the session's people and
// its own agent (`SessionPlan`), and serves the plan tools' switches.

import {
	type Admission,
	type Admit,
	allow,
	constant,
	defineFacet,
	deny,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { NEW_PLAN, planOf } from "./changes.ts";
import { PLAN_SWITCHES, PlanToolsKind, SessionPlan } from "./contract.ts";
import { planPlugin } from "./plugin.ts";
import { PlanStore, serveStore } from "./store.ts";

const PlanSwitches = planPlugin.thingValue(PlanToolsKind, "switches", switchesValue(PLAN_SWITCHES));

/** What a session whose plan nobody touched has. */
const UNWRITTEN = planOf(NEW_PLAN);

export default defineFacet((host, self) => {
	serveStore(host);
	serveToolSwitches(host, PlanToolsKind, PLAN_SWITCHES, PlanSwitches);
	// Only once the session is removed for good: archiving or resetting a conversation keeps its plan.
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(PlanStore, {})).forget({ session }, ctx);
	});
	host.serve(
		SessionPlan,
		({ session }, principal, _admitted, self) => {
			const store = self.get(PlanStore, {});
			const rows = self.liveQuery(store.plans.ofSession, { session }, { first: 1 });
			return {
				plan: self.derive([rows], ([found]) => found.rows[0] ?? UNWRITTEN),
				change: (change, ctx) =>
					store.change({ session, change, by: principal.kind === "person" ? "person" : "agent" }, ctx),
			};
		},
		{ admit: admitAtSession },
	);
});

// One constant per answer, so an unchanged one re-admits nobody.
const READ = allow({});
const EDIT = allow({ granted: ["edit"] });
const NOT_HERE: Admission<never> = deny("plan: no access to this session");

/** A person by what they may do with the session's agent, live: Read shows the plan, Send changes it. */
const admitAtSession: Admit<typeof SessionPlan, PiRoamPrincipal> = ({ session }, principal, self) => {
	switch (principal.kind) {
		case "server":
			return constant(EDIT);
		case "worker":
			return constant(principal.session === session ? EDIT : NOT_HERE);
		case "person": {
			const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
			return self.derive([answer], ([given]) => {
				if (given === null || !given.ticks.includes("read")) return NOT_HERE;
				return given.ticks.includes("send") ? EDIT : READ;
			});
		}
	}
};
