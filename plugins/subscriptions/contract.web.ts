// Web contract for `rcarmo.subscriptions`: exports the session `sidePart` token so other parts can open it.

import { plugin } from "@earendil-works/pi-roam/v1/web";

const subscriptionsWeb = plugin("rcarmo.subscriptions");

/** The session-area Subscriptions split/tab pane (`~side/rcarmo.subscriptions.pane`). */
export const SubscriptionsPane = subscriptionsWeb.sidePart<undefined>("pane");
