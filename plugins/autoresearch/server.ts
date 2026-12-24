// Server facet for `rcarmo.autoresearch`: keeps each experiment and its trials, and what an experiment is for one caller.

import { BACKGROUND_CONTEXT, callerKeyOf, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { callerOf, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { type Driver, type Experiment, ExperimentKind, MAX_TRIALS } from "./contract.ts";
import { interrupt, type Nudge, nudge, nudgeText } from "./drive.ts";
import { messages } from "./messages.ts";
import { ExperimentsStore, serveStore } from "./store.ts";

export default defineFacet((host) => {
	serveStore(host);
	thingServer(host, ExperimentKind, {
		implement: ({ thing, caller, self }) => {
			const store = self.get(ExperimentsStore, {});
			const runtime = self.registry(ServerRuntime);
			const by = caller.kind === "person" ? "person" : "agent";
			const drive = (conversation: Driver["conversation"] | null): Driver | null =>
				caller.kind === "agent" && conversation !== null ? { session: caller.session, conversation } : null;
			const goOn = (driver: Driver, now: Experiment, why: Nudge) =>
				nudge(runtime, driver, nudgeText(thing, now, why), () =>
					runtime.value.host.root(
						async (root) => (await root.get(ExperimentsStore, {})).wait({ experiment: thing }, root),
						BACKGROUND_CONTEXT,
					),
				);
			return {
				experiment: () =>
					self.derive(
						[self.liveQuery(store.experiments.one, { experiment: thing }, { first: 1 })],
						([{ rows }]) => {
							const row = rows[0];
							if (row === undefined) throw new Error("autoresearch: an experiment without its row");
							return row;
						},
					),
				trials: () =>
					self.derive(
						// The baseline and every trial: `maxTrials` bounds them.
						[self.liveQuery(store.trials.of, { experiment: thing }, { first: MAX_TRIALS + 1 })],
						([{ rows }]) => [...rows],
					),
				beginTrial: ({ conversation, ...args }, ctx) =>
					store.begin(
						{ experiment: thing, owner: callerKeyOf(caller), driver: drive(conversation), ...args },
						ctx,
					),
				finishTrial: (report, ctx) => store.finish({ experiment: thing, report }, ctx),
				abandonTrial: ({ token }, ctx) => store.abandon({ experiment: thing, token }, ctx),
				writeNote: ({ trial, text }, ctx) => store.note({ experiment: thing, trial, text }, ctx),
				turnEnded: async ({ conversation, ...end }, ctx) => {
					const driver = drive(conversation);
					if (driver === null) return null;
					const now = await store.turnEnded({ experiment: thing, driver, ...end }, ctx);
					if (now !== null) goOn(driver, now, "turnEnded");
					return null;
				},
				setLimits: (limits, ctx) => store.limit({ experiment: thing, ...limits }, ctx),
				stopLoop: async ({ summary, removes }, ctx) => {
					const { experiment, driver } = await store.stop(
						{ experiment: thing, by, summary: summary ?? null, removes: removes ?? false },
						ctx,
					);
					if (driver !== null) interrupt(runtime, driver);
					return experiment;
				},
				resumeLoop: async (_args, ctx) => {
					const { experiment, driver } = await store.resume({ experiment: thing, by }, ctx);
					if (driver !== null) goOn(driver, experiment, "resumed");
					return experiment;
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			// The baseline is measured where an agent works, so a person has nothing to make one from.
			const maker = callerOf(by);
			if (maker.kind === "person") {
				throw forbidden("autoresearch: a session's agent starts experiments", {
					message: messages.message("agentsOnly"),
				});
			}
			const { baseline, conversation, ...setup } = input;
			await (await ctx.get(ExperimentsStore, {})).create(
				{
					experiment: thing,
					setup,
					runs: baseline.runs,
					driver:
						maker.kind === "agent" && conversation !== null ? { session: maker.session, conversation } : null,
					secondary: baseline.secondary,
					seconds: baseline.seconds,
				},
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(ExperimentsStore, {})).clear({ experiment: thing }, ctx);
		},
	});
});
