// The code tools kind (`rcarmo.astgrep.code`): whether a session's agents get `search`, `scan`, `rewrite` and
// `inspect`, one switch each. The plugin seeds one in Pi, so every session has them unless a place hides it or a nearer one overrides it.
// Data only: every facet imports it.

import { agentTool, type IdOf } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { astgrepPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The tools' switches, in the order Settings shows them. */
export const CODE_SWITCHES = ["search", "scan", "rewrite", "inspect"] as const;

/** The code tools: one switch per tool; Use gives the agents those switched on. */
export const CodeToolsKind = astgrepPlugin.thing("code", toolSwitches(CODE_SWITCHES, "AST-Grep"));

/** A code tools thing's id. */
export type CodeToolsId = IdOf<typeof CodeToolsKind>;

/** The tools' installed names (`rcarmo__astgrep__code__<verb>`). */
export const SEARCH_TOOL = agentTool(CodeToolsKind.name, "search");
export const SCAN_TOOL = agentTool(CodeToolsKind.name, "scan");
export const REWRITE_TOOL = agentTool(CodeToolsKind.name, "rewrite");
export const INSPECT_TOOL = agentTool(CodeToolsKind.name, "inspect");
