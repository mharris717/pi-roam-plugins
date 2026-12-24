// The scheduler plugin's web contract: its side entry's token, so another page part can open a session's schedules
// beside it.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's names on the page: its side entry's token. */
const schedulerWeb = plugin("rcarmo.scheduler");

/** The Schedules pane, a side entry of `SessionParts`: the tasks that send to the session. */
export const SchedulesPane = schedulerWeb.sidePart<undefined>("schedules");
