// A copy of what `rcarmo.plan` serves of a session's plan (`SessionPlan` in that plugin's `contract.ts`). A plugin's
// code never imports another folder's, and a host joins the two only while both declare the same params, state, methods
// and ticks: a change there changes this file too. `test/plan-contract.test.ts` compares them.
import {
	arr,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	plugin,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";

const StepStatus = oneOf("pending", "in_progress", "completed");
const PlanStep = obj({ step: str(), status: StepStatus });
export type PlanStep = Static<typeof PlanStep>;
export const Plan = obj({ revision: int({ min: 0 }), markdown: str(), explanation: str(), plan: arr(PlanStep) });
export type Plan = Static<typeof Plan>;

const Text = str({ max: 64 * 1024 });
const StepText = str({ min: 1, max: 2_000 });
const Index = int({ min: 1 });
const Neighbor = union([Index, StepText]);

const PlanPatch = union([
	obj({
		operation: lit("add"),
		step: StepText,
		status: opt(StepStatus),
		position: opt(oneOf("start", "end")),
		before: opt(Neighbor),
		after: opt(Neighbor),
	}),
	obj({
		operation: lit("update"),
		index: opt(Index),
		match: opt(StepText),
		step: opt(StepText),
		status: opt(StepStatus),
	}),
	obj({ operation: lit("remove"), index: opt(Index), match: opt(StepText) }),
]);

const PlanEdit = union([
	obj({ operation: oneOf("replace", "insert_after", "insert_before"), target: str({ min: 1 }), text: Text }),
	obj({ operation: lit("delete"), target: str({ min: 1 }) }),
	obj({ operation: oneOf("append", "prepend"), text: Text }),
]);

const revision = opt(int({ min: 0 }));
const PlanChange = union([
	obj({ kind: lit("patch"), patches: arr(PlanPatch, { min: 1, max: 100 }), revision }),
	obj({
		kind: lit("update"),
		explanation: opt(Text),
		plan: arr(obj({ step: StepText, status: StepStatus })),
		revision,
	}),
	obj({ kind: lit("edit"), edits: arr(PlanEdit, { min: 1, max: 100 }), revision }),
	obj({ kind: lit("write"), markdown: Text, revision }),
]);

/** Session `session`'s plan as `rcarmo.plan` serves it, one per session. Goals only reads it. */
export const SessionPlan = plugin("rcarmo.plan").remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { plan: Plan },
	methods: { change: method(PlanChange, Plan) },
	ticks: { edit: { gives: ["change"] } },
});
