// Worker facet for `rcarmo.autoresearch`: the tools a session's agent runs an experiment with, in the namespace
// `rcarmo__autoresearch__experiment`. The commands run here, on the machine the agent works on; the server keeps the log.

import {
	agentTool,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	described,
	forbidden,
	int,
	lit,
	nul,
	num,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	str,
	union,
	Workspace,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, inputAuthor, type Location } from "@earendil-works/pi-roam/v1/harness";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import {
	type ConversationId,
	chord,
	defineExtension,
	GenerationTask,
	hook,
	LiveDoc,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	HarnessPlugins,
	HeldThings,
	type Holding,
	makeAsAgents,
	SessionHarness,
	type SessionObjects,
	thingHarness,
	thingTools,
	topLevel,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { adviceFor, LEAVE_MERGE, leaveMerge } from "./advice.ts";
import { failed, type Measurement, measure, runCommand } from "./benchmark.ts";
import {
	changePercent,
	DEFAULT_MAX_TRIALS,
	DEFAULT_TIMEOUT_SECONDS,
	Direction,
	type Experiment,
	ExperimentId,
	ExperimentKind,
	ExperimentSchema,
	type Guard,
	isWithin,
	MAX_SECONDARY_METRICS,
	MetricName,
	Outcome,
	SECONDS_METRIC,
	SETUP_FIELDS,
	type Trial,
	type TrialReport,
	TrialSchema,
} from "./contract.ts";
import { barOf, judge, median, noiseOf, primaryOf, rounded, spreadOf, worthConfirming } from "./judge.ts";
import { autoresearchPlugin } from "./plugin.ts";
import {
	addWorktree,
	changedFiles,
	changeIn,
	checkOnBranch,
	commitChange,
	discardWorktree,
	filesNamedIn,
	putFiles,
	refused,
	removeWorktree,
	repositoryAt,
	resetTo,
	restoreWorktree,
	WORKTREES,
} from "./worktree.ts";

const EXPERIMENT_FROM = `\`experiment\` from start's answer or ${agentTool(Workspace.name, "things")}`;

/** This process: a claim held by another one of the same session is a dead worker's. It outlives a plugin reload. */
const RUNNER = `${process.pid}:${Math.round(performance.timeOrigin)}`;

/** How long giving up a trial may take before the claim is left to run out. */
const CLEANUP_MS = 10_000;

const INSTRUCTIONS = `An experiment improves one number by trial and error, in its own git worktree and branch.
1. \`start\` with the objective, a benchmark command and its metric. The command prints \`METRIC name=number\` lines; the metric \`${SECONDS_METRIC}\` is its wall time and needs none.
2. Form one hypothesis, change files only below the answered \`folder\`, then \`record_run\` with it. The benchmark decides: an improvement beyond the noise is committed, anything else is reverted. Never commit or revert there yourself, and never change a file in \`protect\`. When the file that \`command\` runs is itself what you tune, name it in \`scope\`.
3. What looks like a gain is measured again beside the best, so a trial can take three times the benchmark's time.
4. \`note\` what a surprising result taught you, follow the answer's \`advice\`, then go on with the next idea without asking, until \`trialsLeft\` is 0, ideas run out, or a person stops you; if your turn ends before that, you are told to go on. Prefer simple changes: a small gain isn't worth much ugly code, and with \`simpler: true\` a cleanup is kept when it is as good as the best.
5. \`stop\` with a summary, and tell the person which branch holds the result. ${LEAVE_MERGE} As a subagent, pass that on in your answer: the agent you work for hasn't read it.
Never make the benchmark easier to win: change what is measured, not how. A subagent may do a trial's edits (spawn it with \`location: { folder }\`); run one trial at a time, as parallel benchmarks disturb each other.`;

/** What the tools need of the session, read at each call. */
type Session = {
	location(conversation: ConversationId, context: Context): Promise<Location | undefined>;
	env(location: { machine: string; folder: string }, context: Context): Promise<ExecutionEnv | undefined>;
	/** Runs `fn` as the session's worker after a call failed or was stopped: its own context may be cancelled by then. */
	afterwards(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<unknown>): Promise<unknown>;
	/** The conversation's trials under way in this worker, each until its claim is recorded or given back. */
	trials(conversation: ConversationKey): Set<Promise<unknown>>;
	/** Refuses where the agents' bash is switched off: these tools run commands too. */
	checkMayRun(): void;
};

export default defineFacet((host) => {
	contribute(host, autoresearchPlugin.id("tools"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harness = self.registry(SessionHarness);
		const held = self.registry(HeldThings);
		const trials = new Map<ConversationKey, Set<Promise<unknown>>>();
		const session: Session = {
			trials: (conversation) => {
				const known = trials.get(conversation) ?? new Set();
				trials.set(conversation, known);
				return known;
			},
			location: async (conversation, context) => harness.value?.location(conversationKey(conversation), context),
			env: async ({ machine, folder }, context) =>
				harness.value?.env({ machine: machine as Location["machine"], folder }, context),
			afterwards: async (fn) => {
				const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
				const timer = setTimeout(() => cancel(new Error("autoresearch: the server did not answer")), CLEANUP_MS);
				try {
					return await runtime.value.host.root(fn, context);
				} finally {
					clearTimeout(timer);
				}
			},
			checkMayRun: () => {
				const nearest = held.value?.things.get(CodingToolsKind.name)?.at(-1);
				const use =
					nearest === undefined
						? undefined
						: withTicks(nearest.ref as unknown as Reference<typeof CodingToolsKind.contract>, "use");
				if (use === undefined || use.disabled.value.some((name) => name === "bash")) {
					throw forbidden("autoresearch: bash is switched off here, and experiments run commands");
				}
			},
		};
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: autoresearchPlugin.id("loop"),
				hooks: [
					hook(GenerationTask, {
						onRunEnd: async (end, api, context) => {
							const conversation = conversationKey(api.conversationId);
							const author = inputAuthor(
								end.first === undefined ? undefined : await api.entry(end.first, context),
							);
							// The agent's turns are the goal's to give, within its limits and its Pause. The turn that ended the
							// goal was its too: the experiment then waits for a person.
							const byGoal = author?.kind === "plugin" && author.plugin === GOALS;
							const answered =
								end.kind === "answered" && end.cut === undefined && !byGoal && !hasUnfinishedGoal(held.value);
							// A stopped trial gives its claim back first.
							await Promise.allSettled(trials.get(conversation) ?? []);
							// A message that waited began the next turn already: that one's end counts.
							if ((await api.snapshot(LiveDoc, api.conversationId, context))?.run !== undefined) return;
							// Those held, not those this worker saw run: it may have started, or loaded this code, since. The server
							// knows which are this conversation's.
							for (const { thing, depth } of held.value?.things.get(ExperimentKind.name) ?? []) {
								if (depth !== 0) continue;
								await tidy("ending a turn", () =>
									session.afterwards(async (ctx) =>
										(await getThingWith(ExperimentKind, thing as ExperimentId, "run", ctx)).turnEnded(
											{ conversation, runner: RUNNER, answered },
											ctx,
										),
									),
								);
							}
						},
					}),
				],
			}),
		]);
		// Gives the agent nothing by itself, but a kind without a part is not among the things held.
		thingHarness(self, ExperimentKind, () => ({}));
		thingTools(self, ExperimentKind, {
			description:
				// Its first 115 characters are all that an agent sees which leaves the experiment to a subagent.
				"Improve a number (speed, size, score) by benchmarked trials on a git branch that only the person merges; " +
				"keeps improvements and reverts the rest.",
			instructions: INSTRUCTIONS,
			tools: ({ here }) => [
				start(here, session),
				setLimits(),
				recordRun(session),
				note(),
				status(),
				stop(session),
				resume(session),
			],
		});
	});
});

/** The Goals plugin and its kind: another plugin's, known by name alone. Where it is off, there is no such thing. */
const GOALS = "rcarmo.goals";
const GOAL_KIND = `${GOALS}.goal`;

/** Whether the session has a goal that isn't complete or stopped: it alone says when the agent goes on. */
function hasUnfinishedGoal(holding: Holding | null | undefined): boolean {
	return (holding?.things.get(GOAL_KIND) ?? []).some(({ depth, ref }) => {
		// Cast: another plugin's kind, of which only this is read; a goal without it counts as none.
		const goal = ref as unknown as { readonly goal?: { readonly value?: { readonly status?: string } } };
		const status = goal.goal?.value?.status;
		return depth === 0 && status !== undefined && status !== "complete" && status !== "stopped";
	});
}

/** The conversation that calls, as what runs the experiment; null for a subagent's, which ends with its task. */
async function driving(api: Parameters<typeof topLevel>[0], context: Context): Promise<ConversationKey | null> {
	return (await topLevel(api, context)) ? conversationKey(api.conversationId) : null;
}

/** The environment at an experiment's folder or repository; refused where this session can't reach it. */
async function envAt(session: Session, machine: string, folder: string, context: Context): Promise<ExecutionEnv> {
	const env = await session.env({ machine, folder }, context);
	if (env === undefined) throw refused("you can't work on the machine this experiment runs on");
	return env;
}

function commandFolder({ folder, subfolder }: Pick<Experiment, "folder" | "subfolder">): string {
	return subfolder === "" ? folder : `${folder}/${subfolder}`;
}

/** The most protected paths an experiment keeps. */
const MAX_PROTECTED = 100;

/** `path` as the experiment keeps it: without `./` or a last `/`; refused where it leaves the folder. */
function pathBelow(path: string): string {
	const clean = path.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
	if (clean === "" || clean.startsWith("/") || clean.split("/").some((part) => part === ".." || part === ".")) {
		throw refused(`${path}: name files and folders below where you work`);
	}
	return clean;
}

/** A branch and folder name from the experiment's name, unique by its random end. */
function slugOf(name: string): string {
	const text = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 40)
		.replace(/^-+|-+$/g, "");
	return `${text || "experiment"}-${crypto.randomUUID().slice(0, 8)}`;
}

function start(here: SessionObjects["here"], session: Session) {
	return defineTool({
		name: "start",
		description:
			"Starts an experiment in the git repository you work in: makes a branch with a worktree of its own from the last " +
			"commit, measures the baseline there, and makes the experiment people can watch. Nothing is made when the " +
			"baseline fails. Edit below `folder` from then on.",
		parameters: obj({
			name: described(
				str({ min: 1, max: 200 }),
				"What people see it as, such as `Faster test suite`; no other experiment's name.",
			),
			objective: described(SETUP_FIELDS.objective, "What to improve and what must stay as it is."),
			command: described(
				SETUP_FIELDS.command,
				"The benchmark: a shell command, run where you work in the worktree.",
			),
			metric: described(
				obj({ name: MetricName, unit: opt(str({ max: 16 })), direction: Direction }),
				`The primary metric: its name as printed (\`METRIC name=number\`, or \`${SECONDS_METRIC}\`, the wall time), its unit where it has one, and whether lower or higher is better.`,
			),
			checks: opt(
				described(
					SETUP_FIELDS.checks,
					"A shell command that must pass before an improvement is kept, such as the tests.",
				),
			),
			include: opt(
				described(
					arr(str({ min: 1, max: 1_000 }), { max: 50 }),
					"Uncommitted files or folders to start with, relative to where you work, such as a benchmark script you just wrote. An ignored file must be named itself. Other uncommitted changes are left out.",
				),
			),
			samples: opt(
				described(
					SETUP_FIELDS.samples,
					"Runs per measurement; their median counts. 3 show large gains, about 15 gains of a few percent. Fixed after the start (default 1). A steadier benchmark shows more than extra runs do.",
				),
			),
			confirm: opt(
				described(
					bool(),
					"Whether what looks like a gain is measured a second time, and the best again beside it (default true). Pass false only for a number that never varies, such as a file's size.",
				),
			),
			minImprovement: opt(
				described(SETUP_FIELDS.minImprovement, "Percent a trial must beat the best by to be kept (default 0)."),
			),
			guards: opt(
				described(
					arr(obj({ name: MetricName, direction: Direction, tolerance: num({ min: 0, max: 1_000 }) }), {
						max: MAX_SECONDARY_METRICS,
					}),
					"Other printed metrics that must not get worse, such as memory: which direction is better, and by how many percent of the baseline each may worsen.",
				),
			),
			scope: opt(
				described(
					SETUP_FIELDS.scope,
					"The only files and folders trials may change, relative to where you work (default: all but the protected ones). Name the file `command` runs when that is what you tune.",
				),
			),
			protect: opt(
				described(
					SETUP_FIELDS.protect,
					"Files and folders trials must not change, such as test data. The files that `command` and `checks` name are protected anyway, unless `scope` names them.",
				),
			),
			maxTrials: opt(described(SETUP_FIELDS.maxTrials, `Trials before it ends (default ${DEFAULT_MAX_TRIALS}).`)),
			timeoutSeconds: opt(
				described(
					SETUP_FIELDS.timeoutSeconds,
					`The most one command run may take (default ${DEFAULT_TIMEOUT_SECONDS}).`,
				),
			),
		}),
		structuredOutputSchema: obj({
			experiment: ExperimentId,
			folder: str(),
			branch: str(),
			baseline: num(),
			spread: described(num(), "The noise between runs; 0 from one run."),
			protect: described(SETUP_FIELDS.protect, "What trials must not change."),
			included: described(arr(str()), "The uncommitted files it starts with."),
			trialsLeft: int(),
		}),
		subject: ({ name }) => ({ name: name ?? null }),
		execute: async ({ name, include, guards, metric, ...given }, api, context) => {
			session.checkMayRun();
			const location = await session.location(api.conversationId, context);
			if (location === undefined) throw refused("you work in no folder; experiments need a git repository");
			const env = await envAt(session, location.machine, location.folder, context);
			const repository = await repositoryAt(env, location.folder, context);
			const worktree = await addWorktree(
				env,
				repository,
				{ cwd: location.folder, slug: slugOf(name), include: include ?? [] },
				context,
			);
			try {
				const inWorktree = await envAt(session, location.machine, worktree.folder, context);
				const { subfolder } = repository;
				const scope = (given.scope ?? []).map(pathBelow);
				const named = await filesNamedIn(
					inWorktree,
					commandFolder({ folder: worktree.folder, subfolder }),
					[given.command, given.checks ?? ""],
					context,
				);
				const protect = [
					...new Set([...(given.protect ?? []).map(pathBelow), ...named.filter((file) => !isWithin(file, scope))]),
				].slice(0, MAX_PROTECTED);
				const setup = {
					objective: given.objective,
					command: given.command,
					checks: given.checks ?? "",
					metric: { ...metric, unit: metric.unit ?? "" },
					samples: given.samples ?? 1,
					confirm: given.confirm ?? true,
					minImprovement: given.minImprovement ?? 0,
					maxTrials: given.maxTrials ?? DEFAULT_MAX_TRIALS,
					timeoutSeconds: given.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS,
					machine: location.machine,
					repository: repository.top,
					folder: worktree.folder,
					subfolder,
					scope,
					protect,
					guards: [] as Guard[],
					branch: worktree.branch,
					base: worktree.base,
				};
				const measured = await runBenchmark(inWorktree, { ...setup, guards: guards ?? [] }, context);
				if (!measured.ok) {
					throw refused(
						`the baseline failed, so nothing was made. ${measured.detail} The worktree starts from the last commit: ` +
							`name uncommitted files the benchmark needs in \`include\`.\n${measured.output}`,
					);
				}
				setup.guards = (guards ?? []).map(({ name: guarded, direction, tolerance }) => {
					const at = measured.secondary.find((metric) => metric.name === guarded)?.value;
					if (at === undefined) {
						throw refused(`the baseline printed no \`METRIC ${guarded}=<number>\`, which you guard`);
					}
					const slack = (Math.abs(at) * tolerance) / 100;
					return { name: guarded, direction, limit: rounded(direction === "lower" ? at + slack : at - slack) };
				});
				await resetTo(inWorktree, worktree, worktree.base, context);
				const baseline = {
					runs: measured.runs,
					secondary: measured.secondary,
					seconds: measured.seconds,
				};
				const conversation = await driving(api, context);
				const experiment = await chord(
					(ctx) =>
						makeAsAgents(
							here,
							undefined,
							ExperimentKind,
							{ name, input: { ...setup, conversation, baseline } },
							ctx,
						),
					context,
				);
				return answered({
					experiment,
					folder: commandFolder(setup),
					branch: worktree.branch,
					baseline: median(measured.runs),
					spread: spreadOf(measured.runs),
					protect,
					included: [...worktree.included],
					trialsLeft: setup.maxTrials,
				});
			} catch (error) {
				await tidy("removing a failed start's worktree", () =>
					discardWorktree(env, repository.top, worktree, BACKGROUND_CONTEXT),
				);
				throw error;
			}
		},
	});
}

/** Cleans up after a failure, whose own error is the one to throw. */
async function tidy(what: string, work: () => Promise<unknown>): Promise<void> {
	try {
		await work();
	} catch (error) {
		reportError(`autoresearch: ${what}`, error, BACKGROUND_CONTEXT);
	}
}

function runBenchmark(
	env: ExecutionEnv,
	setup: Pick<Experiment, "command" | "metric" | "samples" | "timeoutSeconds" | "folder" | "subfolder"> & {
		readonly guards: readonly { readonly name: string }[];
	},
	context: Context,
): Promise<Measurement> {
	return measure(
		env,
		{
			command: setup.command,
			metric: setup.metric.name,
			guarded: setup.guards.map(({ name }) => name),
			samples: setup.samples,
			timeoutSeconds: setup.timeoutSeconds,
			cwd: commandFolder(setup),
		},
		context,
	);
}

function recordRun(session: Session) {
	return defineTool({
		name: "record-run",
		description:
			`Benchmarks the change you made in the experiment's folder and records the trial (${EXPERIMENT_FROM}). An ` +
			"improvement that passes the checks is committed on the experiment's branch; anything else is reverted, so the " +
			"folder is ready for the next idea either way. Refused, with the change left as it is, when nothing changed since the " +
			"last kept trial or a file changed that trials must not change.",
		parameters: obj({
			experiment: ExperimentId,
			hypothesis: described(str({ min: 1, max: 500 }), "What you changed and why it should help, in a sentence."),
			simpler: opt(
				described(
					bool(),
					"The change makes the code simpler: keep it when it is as good as the best, not only better.",
				),
			),
		}),
		structuredOutputSchema: obj({
			trial: int(),
			outcome: Outcome,
			value: described(union([num(), nul()]), "The primary metric; null when the benchmark gave none."),
			best: described(num(), "The best value now."),
			changePercent: described(
				union([num(), nul()]),
				"This trial against the baseline; null without a value or from 0.",
			),
			spread: described(num(), "How far apart measurements of the same code came out."),
			detail: described(str(), "Why it failed, or was judged as it was; empty where the value says it all."),
			advice: described(
				str(),
				"What to do about a gain within the noise, a repeated idea, or a loop that is stuck; empty otherwise.",
			),
			trialsLeft: int(),
			output: described(str(), "The end of the last command's output."),
		}),
		subject: ({ hypothesis }) => ({ hypothesis: hypothesis ?? null }),
		execute: async ({ experiment: id, hypothesis, simpler }, api, context) => {
			session.checkMayRun();
			const conversation = await driving(api, context);
			const trials = conversation === null ? undefined : session.trials(conversation);
			const recorded = record(session, id, { hypothesis, simpler: simpler ?? false, conversation }, context);
			trials?.add(recorded);
			try {
				return answered(await recorded);
			} finally {
				trials?.delete(recorded);
			}
		},
	});
}

/** Claims the next trial, runs it and records it; a claim whose trial wasn't recorded is given back. */
async function record(
	session: Session,
	id: ExperimentId,
	{
		hypothesis,
		simpler,
		conversation,
	}: { readonly hypothesis: string; readonly simpler: boolean; readonly conversation: ConversationKey | null },
	context: Context,
) {
	const { token, trial, experiment } = await chord(
		async (ctx) =>
			(await getThingWith(ExperimentKind, id, "run", ctx)).beginTrial(
				{ hypothesis, runner: RUNNER, conversation },
				ctx,
			),
		context,
	);
	try {
		const { output, bar, ...report } = await runTrial(session, experiment, { trial, hypothesis, simpler }, context);
		const { after, trials } = await chord(async (ctx) => {
			const recording = await getThingWith(ExperimentKind, id, "run", ctx);
			// The earlier trials: what this one adds is known here.
			return { trials: recording.trials.value, after: await recording.finishTrial({ token, ...report }, ctx) };
		}, context);
		const value = primaryOf(report);
		const spread = noiseOf(report);
		const recorded = { ...report, value, spread, trial, hypothesis, note: "", at: 0 as Trial["at"] };
		return {
			trial,
			outcome: report.outcome,
			value,
			best: after.best,
			changePercent: value === null ? null : (changePercent(value, after.baseline) ?? null),
			spread,
			detail: report.detail,
			advice: adviceFor(after, [...trials.filter((each) => each.trial < trial), recorded], {
				bar,
				subagent: conversation === null,
			}),
			trialsLeft: after.maxTrials - after.trials,
			output,
		};
	} catch (error) {
		await tidy("giving up a trial", () =>
			session.afterwards(async (ctx) =>
				(await getThingWith(ExperimentKind, id, "run", ctx)).abandonTrial({ token }, ctx),
			),
		);
		throw error;
	}
}

/** Benchmarks the worktree's change against the best, then commits or reverts it. */
async function runTrial(
	session: Session,
	experiment: Experiment,
	{ trial, hypothesis, simpler }: { readonly trial: number; readonly hypothesis: string; readonly simpler: boolean },
	context: Context,
): Promise<Omit<TrialReport, "token"> & { readonly output: string; readonly bar: number }> {
	const { folder, commit: best } = experiment;
	const above = await envAt(session, experiment.machine, experiment.repository, context);
	if (!(await folderExists(above, folder, context))) {
		throw refused("this experiment's worktree was removed; `resume` the experiment to make it again");
	}
	const env = await envAt(session, experiment.machine, folder, context);
	await checkOnBranch(env, experiment, context);
	const tree = await changeIn(env, folder, best, context);
	if (tree === undefined) throw refused(`nothing changed in ${folder} since the best trial; edit there first`);
	await checkAllowed(env, experiment, tree, context);

	const measured = await measureTrial(env, experiment, { tree, simpler }, context);
	const { failure, output, ...rest } = measured;
	const report = { ...rest, simpler, detail: "", commit: "" };
	if (failure !== undefined) {
		await resetTo(env, experiment, best, context);
		return { ...report, outcome: "failed", detail: failure, output, bar: 0 };
	}
	const { keep, why } = judge(report, experiment);
	const bar = barOf(report, experiment);
	if (!keep) {
		await resetTo(env, experiment, best, context);
		return { ...report, outcome: "reverted", detail: why, output, bar };
	}
	if (experiment.checks !== "") {
		const { timeoutSeconds } = experiment;
		const checks = await runCommand(
			env,
			experiment.checks,
			{ cwd: commandFolder(experiment), timeoutSeconds },
			context,
		);
		if (checks.failure !== undefined) {
			await resetTo(env, experiment, best, context);
			const detail = failed("The checks", checks);
			return { ...report, outcome: "checks-failed", detail, output: checks.output, bar };
		}
	}
	const { name, unit } = experiment.metric;
	const message = `${hypothesis}\n\nAutoresearch trial ${trial}: ${name} ${experiment.best}${unit} -> ${primaryOf(report)}${unit}`;
	const commit = await commitChange(env, folder, { tree, parent: best, message }, context);
	await resetTo(env, experiment, commit, context);
	return { ...report, outcome: "kept", detail: why, commit, output, bar };
}

/** What a trial's benchmarks gave; with `failure`, no runs. */
type TrialMeasurement = Pick<TrialReport, "rounds" | "again" | "secondary" | "seconds"> & {
	readonly failure?: string;
	readonly output: string;
};

/**
 * Measures the trial, `tree` in the worktree; where that looks like a gain, the best again and then the trial again. A
 * machine that got faster or slower in between shows as noise then, not as a gain.
 */
async function measureTrial(
	env: ExecutionEnv,
	experiment: Experiment,
	{ tree, simpler }: { readonly tree: string; readonly simpler: boolean },
	context: Context,
): Promise<TrialMeasurement> {
	const failure = ({ detail, seconds, output }: Measurement & { ok: false }, before = 0): TrialMeasurement => ({
		rounds: [],
		again: [],
		secondary: [],
		seconds: before + seconds,
		failure: detail,
		output,
	});
	const first = await runBenchmark(env, experiment, context);
	if (!first.ok) return failure(first);
	const once = { rounds: [first.runs], again: [], secondary: first.secondary, seconds: first.seconds };
	if (!experiment.confirm || !worthConfirming(first, simpler, experiment)) return { ...once, output: first.output };

	let best: Measurement;
	try {
		await putFiles(env, experiment, experiment.commit, context);
		best = await runBenchmark(env, experiment, context);
	} catch (error) {
		// Stopped meanwhile: the change stays for the next record.
		await tidy("putting a trial's change back", () => putFiles(env, experiment, tree, BACKGROUND_CONTEXT));
		throw error;
	}
	await putFiles(env, experiment, tree, context);
	if (!best.ok) {
		throw refused(`the best trial's code no longer passes its benchmark, so nothing was judged. ${best.detail}`);
	}
	const seconds = first.seconds + best.seconds;
	const second = await runBenchmark(env, experiment, context);
	if (!second.ok) return failure(second, seconds);
	return {
		rounds: [first.runs, second.runs],
		again: best.runs,
		secondary: first.secondary.flatMap(({ name, value }) => {
			const again = second.secondary.find((metric) => metric.name === name);
			return again === undefined ? [] : [{ name, value: median([value, again.value]) }];
		}),
		seconds: seconds + second.seconds,
		output: second.output,
	};
}

/** Refuses a change to a protected file, or outside the scope: a trial must not win by changing what measures it. */
async function checkAllowed(env: ExecutionEnv, experiment: Experiment, tree: string, context: Context): Promise<void> {
	const { commit: best, protect, scope, trials } = experiment;
	const cwd = commandFolder(experiment);
	const changed = (paths?: readonly string[], added = false) =>
		changedFiles(env, cwd, best, tree, { ...(paths && { paths }), added }, context);
	const refuse = async (files: readonly string[], why: string) => {
		const fresh = new Set(await changed(undefined, true));
		const kept = files.filter((file) => !fresh.has(file));
		const undo = [
			...(kept.length > 0 ? [`run \`git checkout ${best.slice(0, 12)} -- ${some(kept, " ")}\` in ${cwd}`] : []),
			...(kept.length < files.length
				? [
						`delete ${some(
							[...fresh].filter((file) => files.includes(file)),
							", ",
						)}`,
					]
				: []),
		].join(" and ");
		const instead =
			trials === 0
				? "`set_limits` with every file you tune in `scope`"
				: "`stop`, and `start` again with every file you tune in `scope`";
		throw refused(
			`trials must not change ${some(files, ", ")}, ${why}. To undo it, ${undo}. If you must change it, ${instead}.`,
		);
	};
	if (protect.length > 0) {
		const touched = await changed(protect);
		if (touched.length > 0) await refuse(touched, "which measures them");
	}
	if (scope.length > 0) {
		const within = new Set(await changed(scope));
		const outside = (await changed()).filter((file) => !within.has(file));
		if (outside.length > 0) await refuse(outside, "which lies outside the experiment's scope");
	}
}

/** The first of `files`, and how many more there are. */
function some(files: readonly string[], between: string): string {
	const more = files.length > 5 ? ` and ${files.length - 5} more` : "";
	return `${files.slice(0, 5).join(between)}${more}`;
}

function setLimits() {
	return defineTool({
		name: "set-limits",
		description:
			`Changes which files an experiment's trials may change (${EXPERIMENT_FROM}), before its first trial is recorded. ` +
			"Paths are relative to where the commands run.",
		parameters: obj({
			experiment: ExperimentId,
			scope: opt(
				described(SETUP_FIELDS.scope, "The only files and folders trials may change; empty: any not protected."),
			),
			protect: opt(
				described(
					SETUP_FIELDS.protect,
					"Files and folders trials must not change (default: as before, without what `scope` names).",
				),
			),
		}),
		structuredOutputSchema: obj({ scope: SETUP_FIELDS.scope, protect: SETUP_FIELDS.protect }),
		execute: async ({ experiment, scope, protect }, _api, context) => {
			const limits = {
				...(scope && { scope: scope.map(pathBelow) }),
				...(protect && { protect: protect.map(pathBelow) }),
			};
			const after = await chord(
				async (ctx) => (await getThingWith(ExperimentKind, experiment, "run", ctx)).setLimits(limits, ctx),
				context,
			);
			return answered({ scope: after.scope, protect: after.protect });
		},
	});
}

function note() {
	return defineTool({
		name: "note",
		description: `Writes what trial \`trial\` taught you into the experiment's lab notebook, replacing its note (${EXPERIMENT_FROM}).`,
		parameters: obj({
			experiment: ExperimentId,
			trial: described(int({ min: 0 }), "The trial's number; 0 is the baseline."),
			text: str({ max: 1_000 }),
		}),
		structuredOutputSchema: obj({}),
		execute: async ({ experiment, trial, text }, _api, context) => {
			await chord(
				async (ctx) =>
					(await getThingWith(ExperimentKind, experiment, "write", ctx)).writeNote({ trial, text }, ctx),
				context,
			);
			return answered({});
		},
	});
}

function status() {
	return defineTool({
		name: "status",
		description:
			`Reads an experiment (${EXPERIMENT_FROM}): its setup, baseline and best, and its last \`last\` trials with their ` +
			"hypotheses, outcomes and notes, oldest first. Read it before you go on with an experiment you don't remember.",
		parameters: obj({
			experiment: ExperimentId,
			last: opt(described(int({ min: 1, max: 200 }), "How many trials (default 20).")),
		}),
		structuredOutputSchema: obj({ experiment: ExperimentSchema, trials: arr(TrialSchema) }),
		replay: "safe",
		execute: async ({ experiment, last }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const read = await getThingWith(ExperimentKind, experiment, "read", ctx);
					return { experiment: read.experiment.value, trials: read.trials.value.slice(-(last ?? 20)) };
				}, context),
			),
	});
}

function stop(session: Session) {
	return defineTool({
		name: "stop",
		description:
			"Ends an experiment: its branch, with a commit per kept trial, stays for the person to review and merge, and its " +
			`worktree is removed (${EXPERIMENT_FROM}). Refused while the worktree holds a change no trial recorded, unless \`discard\` is true.`,
		parameters: obj({
			experiment: ExperimentId,
			summary: described(str({ min: 1, max: 2_000 }), "What worked, what didn't, and what to try next."),
			discard: opt(described(bool(), "Throws away an unrecorded change in the worktree.")),
		}),
		structuredOutputSchema: obj({
			branch: str(),
			commit: str(),
			baseline: num(),
			best: num(),
			bestTrial: int(),
			trials: int(),
			next: described(str(), "What to do with the branch now."),
			worktree: described(union([lit("removed"), lit("gone")]), "`gone`: it was removed before."),
		}),
		execute: async ({ experiment: id, summary, discard }, api, context) => {
			const subagent = (await driving(api, context)) === null;
			const now = await chord(
				async (ctx) => (await getThingWith(ExperimentKind, id, "write", ctx)).experiment.value,
				context,
			);
			const env = await envAt(session, now.machine, now.repository, context);
			const there = await folderExists(env, now.folder, context);
			// Before the stop, so a refusal leaves the experiment running; a trial under way is refused by the stop itself.
			if (there && discard !== true && now.running === null) {
				const inWorktree = await envAt(session, now.machine, now.folder, context);
				await checkOnBranch(inWorktree, now, context);
				if ((await changeIn(inWorktree, now.folder, now.commit, context)) !== undefined) {
					throw refused(`${now.folder} holds a change no trial recorded: record it, or pass \`discard: true\``);
				}
			}
			const after = await chord(
				async (ctx) =>
					(await getThingWith(ExperimentKind, id, "write", ctx)).stopLoop({ summary, removes: true }, ctx),
				context,
			);
			if (there) await removeWorktree(env, after.repository, after, context);
			return answered({
				branch: after.branch,
				commit: after.commit,
				baseline: after.baseline,
				best: after.best,
				bestTrial: after.bestTrial,
				trials: after.trials,
				next: leaveMerge(after, subagent),
				worktree: there ? "removed" : "gone",
			});
		},
	});
}

async function folderExists(env: ExecutionEnv, folder: string, context: Context): Promise<boolean> {
	const exists = await env.exists(folder, context);
	if (!exists.ok) throw refused(`${folder}: ${exists.error.message}`);
	return exists.value;
}

function resume(session: Session) {
	return defineTool({
		name: "resume",
		description:
			`Goes on with a stopped experiment (${EXPERIMENT_FROM}) from its best trial, its worktree made again below ` +
			`\`${WORKTREES}\` where it was removed. Refused after a person stopped it: they resume it on its page.`,
		parameters: obj({ experiment: ExperimentId }),
		structuredOutputSchema: obj({ folder: str(), branch: str(), best: num(), trialsLeft: int() }),
		execute: async ({ experiment: id }, _api, context) => {
			session.checkMayRun();
			const after = await chord(
				async (ctx) => (await getThingWith(ExperimentKind, id, "write", ctx)).resumeLoop({}, ctx),
				context,
			);
			const env = await envAt(session, after.machine, after.repository, context);
			if (!(await folderExists(env, after.folder, context))) {
				await restoreWorktree(env, after.repository, after, context);
			}
			return answered({
				folder: commandFolder(after),
				branch: after.branch,
				best: after.best,
				trialsLeft: after.maxTrials - after.trials,
			});
		},
	});
}
