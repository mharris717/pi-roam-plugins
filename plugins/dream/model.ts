// The model a Dream uses where its settings name none: the one a person's new session there would start with.

import { type Ctx, type PiRoamPrincipal, until, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";

/** How long the model providers may take to list their models. */
const LIST_MS = 15_000;

/**
 * The model new sessions in `workspace` start with: the nearest session defaults' own, else the first model of the
 * nearest provider that offers one, at the medium level, as the start screen picks it. None: no provider offers any.
 */
export async function startModel(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<ModelChoice | undefined> {
	const { model } = await nearestDefaults(workspace, ctx);
	if (model !== null) return model;
	const offered = await ctx.get(SessionModels, { workspace, agents: "new" });
	try {
		await until(offered.complete, (complete) => complete, withAbortSignal(AbortSignal.timeout(LIST_MS), ctx));
	} catch {
		// Too slow a provider: what the others list by now.
		ctx.abortSignal?.throwIfAborted();
	}
	// Given to the server always; optional only in the type.
	const rows = await offered.list?.({}, ctx);
	const row = rows?.findLast(({ models }) => models.length > 0);
	const first = row?.models[0];
	return row === undefined || first === undefined
		? undefined
		: { provider: row.provider, model: first.model, thinking: "medium" };
}
