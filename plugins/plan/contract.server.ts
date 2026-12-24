// Server contract for `rcarmo.plan`: a session's plan for other plugins' server code. A worker or a page holds
// `SessionPlan` (`contract.ts`) instead.

import type { Ctx, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { type Plan, SessionPlan } from "./contract.ts";

/** Session `session`'s plan now, as the caller of `ctx` may read it (the server: any session's). */
export async function readSessionPlan(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<Plan> {
	return (await ctx.get(SessionPlan, { session })).plan.value;
}
