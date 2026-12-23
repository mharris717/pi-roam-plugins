// Web contract for `rcarmo.plan`: exports the session `sidePart` token so other parts can open it.

import { plugin } from "@earendil-works/pi-roam/v1/web";

export const planWeb = plugin("rcarmo.plan");

/** The session-area Plan split/tab pane (`~side/rcarmo.plan.pane`). */
export const PlanPane = planWeb.sidePart<undefined>("pane");
