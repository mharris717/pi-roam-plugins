// Shared contract for `rcarmo.plan`: a session's plan (`SessionPlan`), what a change to it may be (`PlanChange`), and
// the switches of the agents' plan tools (`PlanToolsKind`). Data only: every facet imports it.
import {
	arr,
	int,
	lit,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { planPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The most a plan's Markdown weighs, in UTF-8 bytes. */
export const PLAN_BYTES_MAX = 64 * 1024;

/** What a session's plan is until something is written, and again once it is reset (piclaw's starter plan). */
export const DEFAULT_PLAN = `- [ ] Update this plan thoroughly with ongoing work
- [ ] Clarify the current objective
- [ ] Do the next concrete step
- [ ] Verify the result
- [ ] Report progress and next step
`;

/** A step's three states, in the order a press on its mark goes through them. */
export const STEP_STATUSES = ["pending", "in_progress", "completed"] as const;
export const StepStatus = oneOf(...STEP_STATUSES);
export type StepStatus = (typeof STEP_STATUSES)[number];

export const PlanStep = obj({ step: str(), status: StepStatus });
export type PlanStep = Static<typeof PlanStep>;

/** Who changed a plan: an agent (or a plugin's server code), or a person. */
export const PlanAuthor = oneOf("agent", "person");

/** When a plan last changed (ms since the epoch), and by whom. */
export const PlanUpdate = obj({ at: int(), by: PlanAuthor });

/**
 * A session's plan: its Markdown, and what that says as data (the note before the first step, and the steps in order).
 * `revision` rises with every change; 0 is the starter plan nobody touched yet.
 */
export const Plan = obj({
	revision: int({ min: 0 }),
	markdown: str(),
	explanation: str(),
	plan: arr(PlanStep),
	updated: nullable(PlanUpdate),
});
export type Plan = Static<typeof Plan>;

const Text = str({ max: PLAN_BYTES_MAX });
const StepText = str({ min: 1, max: 2_000 });
const Index = int({ min: 1 });

/** Where an added step goes next to: a step by its place in the plan (from 1) or its text. */
const Neighbor = union([Index, StepText]);

/** One step added, changed or removed. A step is named by `index` (from 1), `match` (its text), or both. */
export const PlanPatch = union([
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
export type PlanPatch = Static<typeof PlanPatch>;

/** One change to the plan's Markdown. `oldText` and `anchorText` are text that occurs in it exactly once. */
export const PlanEdit = union([
	obj({ operation: opt(lit("replace")), oldText: str({ min: 1 }), newText: Text }),
	obj({ operation: lit("delete"), oldText: str({ min: 1 }) }),
	obj({ operation: oneOf("insert_after", "insert_before"), anchorText: str({ min: 1 }), text: Text }),
	obj({ operation: oneOf("append", "prepend"), text: Text }),
]);
export type PlanEdit = Static<typeof PlanEdit>;

/** With it, a change is refused unless the plan is still at this revision. */
const revision = opt(int({ min: 0 }));

/** What each way to change a plan takes. */
export const PATCH = { patches: arr(PlanPatch, { min: 1, max: 100 }), revision };
export const UPDATE = { explanation: opt(Text), plan: arr(obj({ step: StepText, status: StepStatus })), revision };
export const EDIT = { edits: arr(PlanEdit, { min: 1, max: 100 }), revision };
export const WRITE = { markdown: Text, revision };

/** A change to a plan, made whole or not at all. */
export const PlanChange = union([
	obj({ kind: lit("patch"), ...PATCH }),
	obj({ kind: lit("update"), ...UPDATE }),
	obj({ kind: lit("edit"), ...EDIT }),
	obj({ kind: lit("write"), ...WRITE }),
]);
export type PlanChange = Static<typeof PlanChange>;

/**
 * Session `session`'s plan, live. Read by whoever may read the session's transcript; changed (`edit`) by people who may
 * message its agent, and by the session's own agent.
 */
export const SessionPlan = planPlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { plan: Plan },
	methods: { change: method(PlanChange, Plan) },
	ticks: { edit: { gives: ["change"] } },
});

/** The agents' plan tools, a switch each. `get` and `set` are piclaw's other names for `read` and `write`. */
export const PLAN_SWITCHES = ["read", "get", "patch", "update", "edit", "write", "set"] as const;
export type PlanTool = (typeof PLAN_SWITCHES)[number];

/** The plan tools (`rcarmo.plan.tools`): seeded in Pi with every tool on; a place overrides or hides them. */
export const PlanToolsKind = planPlugin.thing("tools", toolSwitches(PLAN_SWITCHES, "Plan"));
