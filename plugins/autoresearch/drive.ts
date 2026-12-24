// Keeps an experiment's loop going: the server's side of the session that runs it. When the agent's turn ends with trials
// left, it gets a message to go on; a person's Stop stops its run, and a person's Resume starts it again.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { LEAVE_MERGE } from "./advice.ts";
import type { Driver, Experiment, ExperimentId } from "./contract.ts";
import { autoresearchPlugin } from "./plugin.ts";

export type Nudge = "turnEnded" | "resumed";

/** What the agent is told, enough to go on after its context was compacted. */
export function nudgeText(experiment: ExperimentId, now: Experiment, why: Nudge): string {
	const left = now.maxTrials - now.trials;
	const what = `experiment \`${experiment}\` (${now.objective.slice(0, 300)})`;
	if (left === 0) return `All ${now.maxTrials} trials of ${what} are used. \`stop\` it with a summary. ${LEAVE_MERGE}`;
	const start = why === "resumed" ? `A person resumed ${what}.` : `Your turn ended, but ${what} is still running.`;
	const folder = now.folderRemoved ? " Its worktree was removed: call `resume` first." : "";
	return (
		`${start}${folder} Trial ${now.trials} of ${now.maxTrials} is done; the best ${now.metric.name} is ${now.best}. ` +
		"Read `status` if you don't remember the trials, then go on with the next idea. If you are out of ideas or need " +
		`the person, \`stop\` it with a summary that says so. ${LEAVE_MERGE}`
	);
}

type Runtime = { readonly value: ServerRuntime };

async function control(
	runtime: Runtime,
	{ session }: Driver,
	act: (session: Reference<typeof SessionControl>, ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>,
): Promise<void> {
	await runtime.value.host.root(
		async (root) => act(await root.get(SessionControl, { session }), root),
		BACKGROUND_CONTEXT,
	);
}

/** Tells the agent to go on, without waiting for it; `failed` runs when its session can't be reached any more. */
export function nudge(runtime: Runtime, driver: Driver, text: string, failed: () => Promise<unknown>): void {
	const sent = control(runtime, driver, (session, ctx) =>
		session.send(
			{
				conversation: driver.conversation,
				text,
				author: { kind: "plugin", plugin: autoresearchPlugin.name, name: "Autoresearch" },
				requestId: uuidv7(),
			},
			ctx,
		),
	);
	sent.catch(failed).catch((error: unknown) => reportError("autoresearch: a nudge", error, BACKGROUND_CONTEXT));
}

/** Stops the agent's run, and with it the benchmark under way, without waiting for it. */
export function interrupt(runtime: Runtime, driver: Driver): void {
	control(runtime, driver, (session, ctx) => session.stop({ conversation: driver.conversation }, ctx)).catch(
		(error: unknown) => reportError("autoresearch: stopping a trial", error, BACKGROUND_CONTEXT),
	);
}
