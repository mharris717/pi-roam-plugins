// The experiments store: one row per experiment, one per trial. Server code of this plugin only: it checks no caller
// (the things layer admits them).

import {
	arr,
	bool,
	EpochMs,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	DriverSchema,
	EXPERIMENT_FIELDS,
	type Experiment,
	ExperimentId,
	ExperimentSchema,
	isWithin,
	MAX_TRIALS,
	MetricValue,
	SETUP_FIELDS,
	TrialReport,
	TrialSchema,
} from "./contract.ts";
import { driftsOf, judge, median, noiseOf, primaryOf, spreadOf } from "./judge.ts";
import { messages } from "./messages.ts";
import { autoresearchPlugin } from "./plugin.ts";

/** Past the commands' own time limits, how long a claim may stay before another process may take it. */
const CLAIM_MARGIN_MS = 120_000;

/** How often in a row the agent is told to go on without recording a trial, before it is left alone. */
const MAX_NUDGES = 2;
/** Of how many measurements the best trial's runs count, the newest: enough to outlive a lucky one, few enough to follow a machine that changed. */
const BEST_MEASUREMENTS = 4;
/** How many drifts are remembered, the newest: two for each trial measured twice. */
const MAX_DRIFTS = 40;

/** Who runs the trial under way, and until when nobody else may start one. */
const Claim = obj({
	token: str(),
	owner: str(),
	runner: str(),
	/** Whether the driver runs it itself: then it can't outlive the driver's turn. A subagent's goes on. */
	driven: bool(),
	trial: int(),
	hypothesis: str(),
	startedAt: EpochMs,
	until: EpochMs,
});

const DriverOrNull = union([DriverSchema, nul()]);

const Stored = obj({
	...EXPERIMENT_FIELDS,
	claim: union([Claim, nul()]),
	driver: DriverOrNull,
	/** How often the agent was told to go on since the last trial. */
	nudges: int(),
});
type Stored = Static<typeof Stored>;

const By = oneOf("person", "agent");

/** The experiment after a stop or resume, and whose run to stop or start for it; null for nobody. */
const Turned = obj({ experiment: ExperimentSchema, driver: DriverOrNull });

export const ExperimentsStore = autoresearchPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		experiments: queries(ExperimentSchema, { one: obj({ experiment: ExperimentId }) }),
		trials: queries(TrialSchema, { of: obj({ experiment: ExperimentId }) }),
		create: method(
			obj({
				experiment: ExperimentId,
				setup: obj(SETUP_FIELDS),
				runs: arr(num()),
				driver: DriverOrNull,
				secondary: arr(MetricValue),
				seconds: num(),
			}),
		),
		begin: method(
			obj({ experiment: ExperimentId, owner: str(), runner: str(), hypothesis: str(), driver: DriverOrNull }),
			obj({ token: str(), trial: int(), experiment: ExperimentSchema }),
		),
		finish: method(obj({ experiment: ExperimentId, report: TrialReport }), ExperimentSchema),
		abandon: method(obj({ experiment: ExperimentId, token: str() })),
		/** Answers the experiment whose agent to tell to go on; null for nobody. */
		turnEnded: method(
			obj({ experiment: ExperimentId, driver: DriverSchema, runner: str(), answered: bool() }),
			union([ExperimentSchema, nul()]),
		),
		/** The agent couldn't be told: the experiment waits. */
		wait: method(obj({ experiment: ExperimentId })),
		limit: method(
			obj({ experiment: ExperimentId, scope: opt(SETUP_FIELDS.scope), protect: opt(SETUP_FIELDS.protect) }),
			ExperimentSchema,
		),
		note: method(obj({ experiment: ExperimentId, trial: int(), text: str() })),
		stop: method(obj({ experiment: ExperimentId, by: By, summary: union([str(), nul()]), removes: bool() }), Turned),
		resume: method(obj({ experiment: ExperimentId, by: By }), Turned),
		/** Removes an experiment's rows. Safe to repeat. */
		clear: method(obj({ experiment: ExperimentId })),
	},
});

const Experiments = autoresearchPlugin.table("experiments", {
	version: 1,
	columns: { experiment: ExperimentId, state: json(Stored, { version: 1 }) },
	key: ["experiment"],
});

const Trials = autoresearchPlugin.table("trials", {
	version: 1,
	columns: { experiment: ExperimentId, trial: int(), entry: json(TrialSchema, { version: 1 }) },
	key: ["experiment", "trial"],
});

/** An experiment as its readers see it: the claim without what only its runner needs. */
function shown({ claim, driver: _driver, nudges: _nudges, ...state }: Stored): Experiment {
	return {
		...state,
		running: claim === null ? null : { trial: claim.trial, hypothesis: claim.hypothesis, startedAt: claim.startedAt },
	};
}

/** Refusals people can meet on the page, by their message. */
type Refusal = "stoppedByPerson" | "notRunning" | "trialRunning" | "noTrialsLeft";

function refused(text: string, message?: Refusal) {
	return message === undefined
		? invalid("args", `autoresearch: ${text}`)
		: invalid("args", `autoresearch: ${text}`, { message: messages.message(message) });
}

function existing<T>(row: T | undefined): T {
	if (row === undefined) throw refused("this experiment no longer exists");
	return row;
}

/** Serves `ExperimentsStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ExperimentsStore, (_params, self) => {
		const experiments = self.table(Experiments);
		const trials = self.table(Trials);
		const now = () => Date.now() as EpochMs;

		return {
			experiments: self.queries(
				experiments,
				{ map: ({ state }) => shown(state), reads: ["state"] },
				{
					one: ({ experiment }: { experiment: ExperimentId }) =>
						query(Experiments).where((row) => eq(row.experiment, experiment)),
				},
			),
			trials: self.queries(
				trials,
				{
					map: ({ entry }) => entry,
					reads: ["entry"],
				},
				{
					of: ({ experiment }: { experiment: ExperimentId }) =>
						query(Trials)
							.where((row) => eq(row.experiment, experiment))
							.orderBy((row) => row.trial, "asc"),
				},
			),
			create: ({ experiment, setup, runs, driver, secondary, seconds }, ctx) =>
				self.tx(async (tx) => {
					const baseline = median(runs);
					const spread = spreadOf(runs);
					tx.put(experiments, {
						experiment,
						state: {
							...setup,
							status: "running",
							stoppedBy: "nobody",
							summary: "",
							baseline,
							best: baseline,
							bestRuns: runs,
							drifts: [],
							bestSpread: spread,
							bestTrial: 0,
							commit: setup.base,
							trials: 0,
							waiting: false,
							folderRemoved: false,
							claim: null,
							driver,
							nudges: 0,
						},
					});
					tx.put(trials, {
						experiment,
						trial: 0,
						entry: {
							trial: 0,
							hypothesis: "",
							outcome: "baseline",
							value: baseline,
							spread,
							secondary,
							detail: "",
							commit: setup.base,
							seconds,
							note: "",
							at: now(),
						},
					});
					return null;
				}, ctx),
			begin: ({ experiment, owner, runner, hypothesis, driver }, ctx) =>
				self.tx(async (tx) => {
					const state = existing(await tx.get(experiments, { experiment })).state;
					if (state.status !== "running") {
						throw state.stoppedBy === "person"
							? refused("a person stopped this experiment; only a person can resume it", "stoppedByPerson")
							: refused("this experiment is stopped; resume it first", "notRunning");
					}
					const { claim } = state;
					// The same owner on another process: the one that held it is gone (a session has one worker at a time).
					const gone = claim !== null && claim.owner === owner && claim.runner !== runner;
					if (claim !== null && !gone && claim.until > now()) {
						throw refused("a trial is still running; run one at a time", "trialRunning");
					}
					if (state.trials >= state.maxTrials) {
						throw refused(`all ${state.maxTrials} trials are used; stop the experiment`, "noTrialsLeft");
					}
					const token = uuidv7();
					const startedAt = now();
					// Every sample, with those that confirm a gain, then the checks, each within the time limit.
					const longest =
						((state.confirm ? 3 : 1) * state.samples + 1) * state.timeoutSeconds * 1_000 + CLAIM_MARGIN_MS;
					const next: Stored = {
						...state,
						waiting: false,
						driver: driver ?? state.driver,
						claim: {
							token,
							owner,
							runner,
							driven: driver !== null,
							trial: state.trials + 1,
							hypothesis,
							startedAt,
							until: (startedAt + longest) as EpochMs,
						},
					};
					tx.update(experiments, { experiment }, { state: next });
					return { token, trial: state.trials + 1, experiment: shown(next) };
				}, ctx),
			finish: ({ experiment, report }, ctx) =>
				self.tx(async (tx) => {
					const state = existing(await tx.get(experiments, { experiment })).state;
					const { claim } = state;
					if (claim === null || claim.token !== report.token) {
						throw refused("this trial was given up and can't be recorded");
					}
					const kept = report.outcome === "kept";
					const value = primaryOf(report);
					const spread = noiseOf(report);
					const verdict = judge(report, state);
					const runs = kept ? report.rounds.flat() : [];
					// Only a gain sets the bar anew: what is simpler and as good counts with the best it replaces.
					const bestRuns = (kept && verdict.better ? runs : [...state.bestRuns, ...report.again, ...runs]).slice(
						-BEST_MEASUREMENTS * state.samples,
					);
					if (kept && (value === null || report.commit === "" || !verdict.keep)) {
						throw refused("only an improvement with its commit can be kept");
					}
					const next: Stored = {
						...state,
						claim: null,
						trials: claim.trial,
						nudges: 0,
						bestRuns,
						drifts: [...state.drifts, ...driftsOf(report, state.bestRuns)].slice(-MAX_DRIFTS),
						best: median(bestRuns),
						...(kept ? { bestSpread: spread, bestTrial: claim.trial, commit: report.commit } : {}),
					};
					tx.update(experiments, { experiment }, { state: next });
					tx.put(trials, {
						experiment,
						trial: claim.trial,
						entry: {
							trial: claim.trial,
							hypothesis: claim.hypothesis,
							outcome: report.outcome,
							value,
							spread,
							secondary: report.secondary,
							detail: report.detail,
							commit: kept ? report.commit : "",
							seconds: report.seconds,
							note: "",
							at: now(),
						},
					});
					return shown(next);
				}, ctx),
			abandon: ({ experiment, token }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(experiments, { experiment });
					if (row?.state.claim?.token === token) {
						tx.update(experiments, { experiment }, { state: { ...row.state, claim: null } });
					}
					return null;
				}, ctx),
			turnEnded: ({ experiment, driver, runner, answered }, ctx) =>
				self.tx(async (tx) => {
					const state = (await tx.get(experiments, { experiment }))?.state;
					const own =
						state?.driver?.session === driver.session && state.driver.conversation === driver.conversation;
					// One that waits goes on with its next trial or a person's Resume, not with whatever turn ends next.
					if (state === undefined || !own || state.status !== "running" || state.waiting) return null;
					const { claim } = state;
					// Under way still: a subagent's trial, whose answer starts the next turn, or one of a turn begun since. A
					// trial of this turn that another process ran died with it.
					const alive = claim !== null && claim.until > now() && (!claim.driven || claim.runner === runner);
					if (alive) return null;
					const goes = answered && state.nudges < MAX_NUDGES;
					const next: Stored = {
						...state,
						claim: null,
						waiting: !goes,
						nudges: goes ? state.nudges + 1 : state.nudges,
					};
					tx.update(experiments, { experiment }, { state: next });
					return goes ? shown(next) : null;
				}, ctx),
			wait: ({ experiment }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(experiments, { experiment });
					if (row !== undefined)
						tx.update(experiments, { experiment }, { state: { ...row.state, waiting: true } });
					return null;
				}, ctx),
			limit: ({ experiment, scope, protect }, ctx) =>
				self.tx(async (tx) => {
					const state = existing(await tx.get(experiments, { experiment })).state;
					if (state.trials > 0) {
						throw refused("trials were recorded, so what they may change stays: stop this one and start another");
					}
					const within = scope ?? state.scope;
					const next: Stored = {
						...state,
						scope: within,
						protect: protect ?? state.protect.filter((path) => !isWithin(path, within)),
					};
					tx.update(experiments, { experiment }, { state: next });
					return shown(next);
				}, ctx),
			note: ({ experiment, trial, text }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(trials, { experiment, trial });
					if (row === undefined) throw refused(`there is no trial ${trial}`);
					tx.update(trials, { experiment, trial }, { entry: { ...row.entry, note: text } });
					return null;
				}, ctx),
			stop: ({ experiment, by, summary, removes }, ctx) =>
				self.tx(async (tx) => {
					const state = existing(await tx.get(experiments, { experiment })).state;
					if (by === "agent" && state.claim !== null && state.claim.until > now()) {
						throw refused("a trial is still running; wait for it, then stop", "trialRunning");
					}
					const next: Stored = {
						...state,
						status: "stopped",
						// A person's stop stays theirs when the agent then closes the experiment.
						stoppedBy: state.status === "stopped" && state.stoppedBy === "person" ? "person" : by,
						summary: summary ?? state.summary,
						claim: null,
						waiting: false,
						folderRemoved: removes || state.folderRemoved,
					};
					tx.update(experiments, { experiment }, { state: next });
					// While the experiment waits, the agent's run is about something else.
					const working = state.status === "running" && !state.waiting;
					return { experiment: shown(next), driver: by === "person" && working ? state.driver : null };
				}, ctx),
			resume: ({ experiment, by }, ctx) =>
				self.tx(async (tx) => {
					const state = existing(await tx.get(experiments, { experiment })).state;
					if (by === "agent" && state.stoppedBy === "person") {
						throw refused("a person stopped this experiment; only a person can resume it", "stoppedByPerson");
					}
					// Already at work: a person's Resume has nobody to wake.
					const wakes = by === "person" && (state.status === "stopped" || state.waiting);
					const next: Stored = {
						...state,
						status: "running",
						stoppedBy: "nobody",
						// An agent's resume makes the worktree again.
						folderRemoved: by === "person" && state.folderRemoved,
						waiting: wakes && state.driver === null,
						nudges: wakes ? 0 : state.nudges,
					};
					tx.update(experiments, { experiment }, { state: next });
					return { experiment: shown(next), driver: wakes ? state.driver : null };
				}, ctx),
			clear: ({ experiment }, ctx) =>
				self.tx(async (tx) => {
					// Trials are numbered without gaps, from the baseline's 0 to the bound.
					for (let trial = 0; trial <= MAX_TRIALS; trial++) tx.delete(trials, { experiment, trial });
					tx.delete(experiments, { experiment });
					return null;
				}, ctx),
		};
	});
}
