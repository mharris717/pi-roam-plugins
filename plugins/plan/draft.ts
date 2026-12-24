// A person's unsaved edit of a session's plan Markdown, a stored page slot: it outlasts another tab, another session and
// a reload, on this device, until it is saved or let go.

import { int, nullable, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { planWeb } from "./contract.web.ts";

/** The draft, and the plan's revision it was begun from. */
const PlanDraft = obj({ markdown: str(), revision: int({ min: 0 }) });
export type PlanDraft = Static<typeof PlanDraft>;

/** Each session's draft; `null`: none, the plan isn't being edited. */
export const PlanDrafts = planWeb.pageSlot<PlanDraft | null>("draft", {
	initial: null,
	stored: { version: 1, schema: nullable(PlanDraft), evict: "last" },
});
