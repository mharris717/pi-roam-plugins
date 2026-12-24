// The plan tools' installed names (`rcarmo__plan__tools__read`), for the worker that installs them and the page that
// draws their cards. Data only.

import { agentTool } from "@earendil-works/pi-roam/v1";
import { type PlanTool, PlanToolsKind } from "./contract.ts";

export const planTool = (tool: PlanTool): string => agentTool(PlanToolsKind.name, tool);
