// The goals plugin's web contract: its pane beside a session, so another plugin's page part can open it there
// (`useSessionSide()?.open(GoalPane)`).
import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's names on the page: its side entry's token. */
const goalsWeb = plugin("rcarmo.goals");

/** The Goal pane, a side entry of `SessionParts`: the session's goal, its limits and its controls. */
export const GoalPane = goalsWeb.sidePart<undefined>("pane");
