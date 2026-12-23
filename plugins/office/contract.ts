// The Office tools kind (`rcarmo.office.tools`): whether a session's agents get the document tools, one switch each.
// The plugin seeds one in Pi, so every session has them unless a place hides it or a nearer one overrides it.

import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { officePlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The tools' switches, in the order Settings shows them. */
export const OFFICE_SWITCHES = ["inspect", "read", "cells"] as const;

/** The document tools: one switch per tool; Use gives the agents those switched on. */
export const OfficeToolsKind = officePlugin.thing("tools", toolSwitches(OFFICE_SWITCHES, "Office"));
