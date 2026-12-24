// The maker of the scheduler plugin's names: each is `rcarmo.scheduler.<short>`. It imports nothing of the plugin's, so
// every file declaring a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const schedulerPlugin = plugin("rcarmo.scheduler");
