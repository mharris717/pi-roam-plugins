// The goal kind on a session's worker: what the agent reads of its goal and the tools it reports with, and the driver
// that gives it the goal's turns.
import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	reportError,
	untilAborted,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { defineExtension, WorkerBusy, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { goalTools } from "./agent-tools.ts";
import { GoalKind } from "./contract.ts";
import { GoalDriver, heldGoals } from "./driver.ts";
import { goalHook } from "./goal-context.ts";
import { PlanChecklist } from "./plan-checklist.ts";
import { goalsPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	const plan = new PlanChecklist();

	// Gives the agent nothing by itself, but a kind without a part is not held for the driver and the hook.
	thingHarness(self, GoalKind, () => ({}));
	thingTools(self, GoalKind, {
		description: "Goals: an objective this session keeps working towards, turn after turn, within limits.",
		instructions:
			"A session has one unfinished goal at a time. While it is active you are given its turns; report each with `checkpoint`. People pause, resume, stop it and change its limits on its page.",
		tools: ({ here }) => goalTools(here, plan),
	});

	contribute(host, goalsPlugin.id("driver"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		const held = part.registry(HeldThings);
		const busy = part.writable(0);
		part.contribute(WorkerBusy, busy);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: goalsPlugin.id("context"),
				hooks: [
					goalHook({
						harness: () => harness.value?.durable,
						goals: () => (held.value ? heldGoals(held.value) : undefined),
					}),
				],
			}),
		]);
		const driver = new GoalDriver({
			harness: () => harness.value,
			settings: () => settings.value,
			holding: () => held.value,
			plan,
			busy: (on) => busy.set(on ? 1 : 0),
		});

		let commits: { detach(): void } | undefined;
		const observe = () => {
			commits?.detach();
			commits = harness.value?.durable.observeCommits({
				// Without a goal to drive, a session's work is none of its business.
				advance: () => {
					if (busy.value > 0) driver.changed("commit");
				},
				end: () => {},
			});
			driver.changed("other");
		};
		/** Follows the goals the agents hold now, until they hold others. */
		let following: { cancel(): void } | undefined;
		const follow = (context: Context) => {
			following?.cancel();
			const goals = withCancel(context);
			following = goals;
			for (const { ref } of heldGoals(held.value)) {
				const goal = withTicks(ref, "read");
				goal?.goal
					.watch(goals.context)
					.then((watch) => watch.start(async () => driver.changed("other")))
					.catch((error: unknown) => {
						if (!goals.context.abortSignal?.aborted)
							reportError("goals: following a goal", error, BACKGROUND_CONTEXT);
					});
			}
			driver.changed("other");
		};

		part.on(harness, observe);
		part.on(settings, () => driver.changed("other"));
		part.onLive(async (ctx) => {
			const { host: workerHost, session } = runtime.value;
			const detachPlan = plan.attach(workerHost, session, ctx);
			const holding = await held.watch(ctx);
			try {
				holding.start(async () => follow(ctx));
				follow(ctx);
				observe();
				await driver.run(ctx);
			} catch (error) {
				if (!ctx.abortSignal?.aborted) throw error;
				await untilAborted(ctx);
			} finally {
				following?.cancel();
				commits?.detach();
				detachPlan();
				await holding.stop();
			}
		});
	});
});
