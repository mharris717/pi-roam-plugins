// Web contract for `rcarmo.usage`: the session side pane's token, so other parts can open it.

import { plugin } from "@earendil-works/pi-roam/v1/web";

const usageWeb = plugin("rcarmo.usage");

/** The session's Usage pane (`~side/rcarmo.usage.pane`). */
export const UsagePane = usageWeb.sidePart<undefined>("pane");
