// Takes scheduled prompts back that wait in their sessions behind another run, when their task is paused, muted or removed.

import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Ctx,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { placeNow } from "./access.ts";
import type { RunId, TaskId, TaskState } from "./contract.ts";
import type { SchedulerStore } from "./own.server.ts";
import { WaitingPrompts } from "./own.ts";

/** How long a session may take to give one back, in milliseconds: its worker may have to start. */
const TAKE_BACK_MS = 15_000;

/** Why someone holds a task's prompts back; `undefined`: nobody does. One that stopped by itself finishes what it sent. */
export function heldBack({ enabled, muted, stopped }: TaskState): "paused" | "muted" | undefined {
	if (!enabled && stopped === null) return "paused";
	return muted ? "muted" : undefined;
}

/**
 * Takes back what task `task` sent and no agent has yet, and logs it as skipped for `reason`. A run made by hand stays,
 * unless the task is `removed`. A session that can't be reached keeps its prompt: that is reported, not thrown.
 */
export async function takeBack(
	store: Reference<typeof SchedulerStore>,
	task: TaskId,
	reason: "paused" | "muted",
	root: Ctx<PiRoamPrincipal>,
	{ removed = false }: { readonly removed?: boolean } = {},
): Promise<void> {
	for (const { run, session, cause } of await store.sent({ task }, root)) {
		if (cause === "manual" && !removed) continue;
		if (await promptBack(session, run, root)) await store.takenBack({ run, reason }, root);
	}
}

/** Takes run `run`'s prompt back from session `session`; `false`: the agent has it, or it can't be reached (reported). */
export async function promptBack(session: SessionId, run: RunId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	try {
		// An archived or removed session runs nothing, and its worker never answers.
		if ((await placeNow(session, root)) !== "live") return false;
		const bounded = withAbortSignal(AbortSignal.timeout(TAKE_BACK_MS), root);
		const waiting = await awaitWithContext(root.get(WaitingPrompts, { session }), bounded);
		return await waiting.takeBack({ run }, bounded);
	} catch (error) {
		// Archived or removed meanwhile.
		if (!isChordError(error, "forbidden") && !isChordError(error, "gone"))
			reportError("scheduler: taking a waiting prompt back", error, BACKGROUND_CONTEXT);
		return false;
	}
}
