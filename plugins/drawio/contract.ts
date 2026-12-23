// The Draw.io plugin's contract: the agents' diagram tools kind (`rcarmo.drawio.diagram`, one switch per tool). Data
// only: every facet imports it.

import type { IdOf } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { drawioPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The diagram tools' switches, in the order Settings shows them. */
export const DIAGRAM_SWITCHES = ["validate", "inspect"] as const;

/** The diagram tools: one switch per tool; Use gives the agents those switched on. */
export const DiagramKind = drawioPlugin.thing("diagram", toolSwitches(DIAGRAM_SWITCHES, "Draw.io"));

/** A diagram tools thing's id. */
export type DiagramId = IdOf<typeof DiagramKind>;
