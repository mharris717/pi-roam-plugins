// The experiment kind (`rcarmo.autoresearch.experiment`): an objective, a benchmark command with its primary metric, and
// the log of every trial. Data only: every facet imports it.

import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { autoresearchPlugin } from "./plugin.ts";

/** The metric every run has without printing it: the benchmark command's own wall time, in seconds. */
export const SECONDS_METRIC = "seconds";
export const MAX_TRIALS = 200;
export const DEFAULT_MAX_TRIALS = 25;
export const DEFAULT_TIMEOUT_SECONDS = 600;
/** The most benchmark runs per measurement. */
export const MAX_SAMPLES = 20;
/** Secondary metrics kept per trial, beside the primary one. */
export const MAX_SECONDARY_METRICS = 12;
export const DETAIL_MAX = 500;

export const MetricName = str({ min: 1, max: 64, pattern: "^[A-Za-z0-9_.-]+$" });
export const Direction = oneOf("lower", "higher");

export const MetricSchema = obj({ name: MetricName, unit: str({ max: 16 }), direction: Direction });
export type Metric = Static<typeof MetricSchema>;

const Positive = int({ min: 1 });
/** A file or folder below where the commands run, `/` between its parts. */
export const PathBelow = str({ min: 1, max: 1_000 });

/** A secondary metric that an improvement must not trade away: how far it may go. */
export const GuardSchema = obj({ name: MetricName, direction: Direction, limit: num() });
export type Guard = Static<typeof GuardSchema>;

/** What an experiment is made with. Only `scope` and `protect` may change after, before the first trial. */
export const SETUP_FIELDS = {
	objective: str({ min: 1, max: 2_000 }),
	command: str({ min: 1, max: 4_000 }),
	/** A command that must pass before an improvement is kept; empty: none. */
	checks: str({ max: 4_000 }),
	metric: MetricSchema,
	/** Benchmark runs per measurement; their median counts. */
	samples: int({ min: 1, max: MAX_SAMPLES }),
	/** How much better than the best a trial must be to be kept, in percent of the best. */
	minImprovement: num({ min: 0, max: 100 }),
	/** Whether what looks like a gain is measured a second time, and the best with it. */
	confirm: bool(),
	guards: arr(GuardSchema, { max: MAX_SECONDARY_METRICS }),
	/** The only files and folders a trial may change; none: any that isn't protected. */
	scope: arr(PathBelow, { max: 50 }),
	/** Files and folders no trial may change: what measures and checks it. */
	protect: arr(PathBelow, { max: 100 }),
	maxTrials: int({ min: 1, max: MAX_TRIALS }),
	/** The most time each command run may take. */
	timeoutSeconds: int({ min: 1, max: 7_200 }),
	machine: str({ min: 1, max: 200 }),
	/** The repository the experiment started in. */
	repository: str({ min: 1, max: 4_096 }),
	/** The experiment's own worktree of it. */
	folder: str({ min: 1, max: 4_096 }),
	/** Where the commands run inside `folder` (empty: at its top). */
	subfolder: str({ max: 4_096 }),
	branch: str({ min: 1, max: 200 }),
	/** The commit the baseline was measured at. */
	base: str({ min: 7, max: 64 }),
} as const;

export const MetricValue = obj({ name: MetricName, value: num() });
export type MetricValue = Static<typeof MetricValue>;

export const Outcome = oneOf("baseline", "kept", "reverted", "failed", "checks-failed");
export type Outcome = Static<typeof Outcome>;

export const TrialSchema = obj({
	/** 0 is the baseline. */
	trial: int({ min: 0 }),
	hypothesis: str({ max: 500 }),
	outcome: Outcome,
	/** The primary metric; null when the benchmark gave none. */
	value: union([num(), nul()]),
	/** Its noise: how far apart its two measurements came out, or its runs where it was measured once. */
	spread: num({ min: 0 }),
	secondary: arr(MetricValue, { max: MAX_SECONDARY_METRICS }),
	/** Why it failed, or was judged as it was; empty where the value says it all. */
	detail: str({ max: DETAIL_MAX }),
	/** The commit that keeps it; empty unless kept or the baseline. */
	commit: str({ max: 64 }),
	seconds: num({ min: 0 }),
	note: str({ max: 1_000 }),
	at: EpochMs,
});
export type Trial = Static<typeof TrialSchema>;

export const RunningTrial = obj({ trial: Positive, hypothesis: str(), startedAt: EpochMs });

/** What an experiment is besides the trial under way. */
export const EXPERIMENT_FIELDS = {
	...SETUP_FIELDS,
	status: oneOf("running", "stopped"),
	stoppedBy: oneOf("nobody", "person", "agent"),
	summary: str(),
	baseline: num(),
	/** The median of `bestRuns`. */
	best: num(),
	/** All runs of the best trial, those that confirmed a later trial included: what the next one is compared with. */
	bestRuns: arr(num()),
	/** How far apart measurements of the same code came out in the last trials measured twice, in parts of its value. */
	drifts: arr(num({ min: 0 })),
	/** The best trial's noise. */
	bestSpread: num({ min: 0 }),
	bestTrial: int({ min: 0 }),
	/** The best trial's commit: where the branch stands, and what a revert goes back to. */
	commit: str(),
	trials: int({ min: 0 }),
	/** The agent's turn ended and nothing makes it go on. */
	waiting: bool(),
	/** The worktree was removed, with the branch kept. */
	folderRemoved: bool(),
} as const;

export const ExperimentSchema = obj({ ...EXPERIMENT_FIELDS, running: union([RunningTrial, nul()]) });
export type Experiment = Static<typeof ExperimentSchema>;

/** What a finished trial reports. */
export const TrialReport = obj({
	token: str({ min: 1, max: 64 }),
	outcome: oneOf("kept", "reverted", "failed", "checks-failed"),
	/** The primary metric's runs, measured once or twice; none when the benchmark failed. */
	rounds: arr(arr(num(), { min: 1, max: MAX_SAMPLES }), { max: 2 }),
	/** The best trial's runs, measured again between the two. */
	again: arr(num(), { max: MAX_SAMPLES }),
	/** The agent says that the change makes the code simpler, so being as good is enough. */
	simpler: bool(),
	secondary: arr(MetricValue, { max: MAX_SECONDARY_METRICS }),
	detail: str({ max: DETAIL_MAX }),
	commit: str({ max: 64 }),
	seconds: num({ min: 0 }),
});
export type TrialReport = Static<typeof TrialReport>;

/** The conversation that runs an experiment's trials: what is told to go on, or stopped. */
export const DriverSchema = obj({ session: SessionId, conversation: ConversationKey });
export type Driver = Static<typeof DriverSchema>;

/** The calling conversation; null for a subagent's, which ends with its task. */
const Conversation = union([ConversationKey, nul()]);

export const ExperimentView = autoresearchPlugin.view("experiment");

export const ExperimentKind = autoresearchPlugin.thing("experiment", {
	version: 1,
	make: { atLeast: editor },
	state: { experiment: ExperimentSchema, trials: arr(TrialSchema) },
	methods: {
		/** Claims the next trial: one at a time per experiment. `runner` names the process that runs it. */
		beginTrial: method(
			obj({
				hypothesis: str({ min: 1, max: 500 }),
				runner: str({ min: 1, max: 100 }),
				conversation: Conversation,
			}),
			obj({ token: str(), trial: int(), experiment: ExperimentSchema }),
		),
		/** Records the claimed trial. */
		finishTrial: method(TrialReport, ExperimentSchema),
		/** Gives the claim back with nothing recorded. */
		abandonTrial: method(obj({ token: str() })),
		/** The agent's turn ended, with an answer or not (stopped, or failed): the server tells it to go on, or waits. */
		turnEnded: method(obj({ conversation: ConversationKey, runner: str({ min: 1, max: 100 }), answered: bool() })),
		/** Changes what trials may change, before the first one is recorded. */
		setLimits: method(obj({ scope: opt(SETUP_FIELDS.scope), protect: opt(SETUP_FIELDS.protect) }), ExperimentSchema),
		writeNote: method(obj({ trial: int({ min: 0 }), text: str({ max: 1_000 }) })),
		/** `removes`: the caller then removes the worktree. */
		stopLoop: method(obj({ summary: opt(str({ max: 2_000 })), removes: opt(bool()) }), ExperimentSchema),
		resumeLoop: method(obj({}), ExperimentSchema),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["experiment", "trials"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "writeNote", "stopLoop", "resumeLoop"],
			atLeast: participant,
		},
		run: {
			label: messages.message("tickRun"),
			for: "agents",
			gives: ["write", "beginTrial", "finishTrial", "abandonTrial", "turnEnded", "setLimits"],
			atLeast: participant,
		},
	},
	input: obj({
		...SETUP_FIELDS,
		conversation: Conversation,
		baseline: obj({
			runs: arr(num(), { min: 1, max: MAX_SAMPLES }),
			secondary: arr(MetricValue, { max: MAX_SECONDARY_METRICS }),
			seconds: num(),
		}),
	}),
});

export type ExperimentId = IdOf<typeof ExperimentKind>;
export const ExperimentId = str<ExperimentId>();

/** How far `value` is from `baseline`, in percent of it, signed; undefined from a baseline of 0. */
export function changePercent(value: number, baseline: number): number | undefined {
	return baseline === 0 ? undefined : Number((((value - baseline) / Math.abs(baseline)) * 100).toFixed(2));
}

/** Whether `path` is one of `paths` or below one of them. */
export function isWithin(path: string, paths: readonly string[]): boolean {
	return paths.some((each) => path === each || path.startsWith(`${each}/`));
}
