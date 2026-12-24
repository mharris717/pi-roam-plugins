// The Office tools kind (`rcarmo.office.doc`): whether a session's agents get the document tools, one switch each.
// The plugin seeds one in Pi, so every session has them unless a place hides it or a nearer one overrides it.

import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { officePlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/**
 * The tools' switches, in the order Settings shows them. Each is the last part of its tool's name as agents see it, `_` and
 * all: under any other name a switch turns nothing off.
 */
export const OFFICE_SWITCHES = ["inspect", "read", "cells", "write_xlsx", "write_docx"] as const;

/** The document tools: one switch per tool; Use gives the agents those switched on. */
export const OfficeToolsKind = officePlugin.thing("doc", toolSwitches(OFFICE_SWITCHES, "Office"));
