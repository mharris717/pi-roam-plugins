// The entry kind of the plan's message in a conversation, for the worker that writes it and the page that hides it.

import { planPlugin } from "./plugin.ts";

export const PlanTold = planPlugin.entry<null>("told");
