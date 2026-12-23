// Web contract for `rcarmo.allowances`: exports the session `sidePart` token so other parts can open it.

import { plugin } from "@earendil-works/pi-roam/v1/web";

const allowancesWeb = plugin("rcarmo.allowances");

/** The session-area Allowances split/tab pane (`~side/rcarmo.allowances.pane`). */
export const AllowancesPane = allowancesWeb.sidePart<undefined>("pane");
