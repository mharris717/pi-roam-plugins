// The scheduler plugin's contract: the scheduled task kind, its schedules and its runs, for this plugin's facets and
// other plugins' code (`@rcarmo/pi-roam-plugin-scheduler/contract`: a plugin wanting nightly work makes a task rather
// than keeping a timer of its own).
//
// A task sends one prompt to one session whenever its schedule says so. Every occurrence is a run with an id of its own,
// written before anything is sent, so nothing is sent twice: a send whose outcome is unknown ends `uncertain`, and no
// code repeats it.

import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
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
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { schedulerPlugin } from "./plugin.ts";

/** The longest prompt a task sends, in characters. */
export const PROMPT_MAX = 100_000;

/** The longest interval, in minutes (a year). */
export const EVERY_MAX = 525_600;

/** How many runs of a task may fail in a row before it stops by itself. */
export const FAILURES_MAX = 5;

/** How many settled runs a task keeps; older ones go as new ones settle. */
export const RUNS_KEPT = 50;

/**
 * When a task runs: a five-field cron expression (or `@daily` and its like) in the task's time zone; every so many
 * minutes, counted from when the schedule was set or resumed; or once, at a date and time (ISO 8601: with an offset or
 * `Z` as it says, without one in the task's time zone) or so long from when it is set (`+45m`, `+2h`, `+3d`: kept as the
 * time it comes to).
 */
export const Schedule = union([
	obj({ kind: lit("cron"), expression: str({ min: 1, max: 200 }) }),
	obj({ kind: lit("every"), minutes: int({ min: 1, max: EVERY_MAX }) }),
	obj({ kind: lit("once"), at: str({ min: 1, max: 64 }) }),
]);

/** When a task runs (see `Schedule`). */
export type Schedule = Static<typeof Schedule>;

/**
 * Hours a task stays quiet, every day in its time zone: from `from` up to `to` (`HH:MM`, over midnight when `to` is the
 * earlier). An occurrence due then waits for the end of them (`defer`: however many came due, one run) or is passed over
 * (`skip`).
 */
export const QuietHours = obj({
	from: str({ min: 5, max: 5 }),
	to: str({ min: 5, max: 5 }),
	mode: oneOf("defer", "skip"),
});

/** Hours a task stays quiet (see `QuietHours`). */
export type QuietHours = Static<typeof QuietHours>;

const Prompt = str({ min: 1, max: PROMPT_MAX });
const TimeZone = str({ min: 1, max: 100 });

/**
 * What a new task says besides its session. `quietHours` and `model` (the model its runs use, put back afterwards) left
 * out: none. `enabled` left out: on; off is paused. `muted` left out: off; a muted task keeps its schedule and logs each
 * occurrence without sending it.
 */
export const TASK_FIELDS = {
	prompt: Prompt,
	schedule: Schedule,
	timezone: TimeZone,
	quietHours: opt(QuietHours),
	model: opt(ModelChoice),
	enabled: opt(bool()),
	muted: opt(bool()),
};

/** A new task: the session it sends to, and `TASK_FIELDS`. */
export const TaskInput = obj({ session: SessionId, ...TASK_FIELDS });

/** A new task (see `TaskInput`). */
export type TaskInput = Static<typeof TaskInput>;

/** A change of a task: what is left out stays; `null` takes the quiet hours or the model away. */
export const TaskChange = obj({
	session: opt(SessionId),
	prompt: opt(Prompt),
	schedule: opt(Schedule),
	timezone: opt(TimeZone),
	quietHours: opt(union([QuietHours, nul()])),
	model: opt(union([ModelChoice, nul()])),
	enabled: opt(bool()),
	muted: opt(bool()),
});

/** A change of a task (see `TaskChange`). */
export type TaskChange = Static<typeof TaskChange>;

/**
 * Why a task stopped by itself: its one time has passed (`finished`), its session was removed (`sessionRemoved`), who
 * set it up may no longer send there (`accessLost`), its model is no longer offered (`modelGone`), or `FAILURES_MAX` runs
 * in a row failed (`failing`).
 */
export const StopReason = oneOf("finished", "sessionRemoved", "accessLost", "modelGone", "failing");

/** Why a task stopped by itself (see `StopReason`). */
export type StopReason = Static<typeof StopReason>;

/** A task as it is now: `nextAt` its next run (`null`: none), `stopped` why it stopped by itself (`null`: it didn't). */
export const TaskState = obj({
	session: SessionId,
	prompt: Prompt,
	schedule: Schedule,
	timezone: TimeZone,
	quietHours: union([QuietHours, nul()]),
	model: union([ModelChoice, nul()]),
	enabled: bool(),
	muted: bool(),
	nextAt: union([EpochMs, nul()]),
	stopped: union([StopReason, nul()]),
});

/** A task as it is now (see `TaskState`). */
export type TaskState = Static<typeof TaskState>;

/** What a caller reads of a task: `null` for who neither edits it nor may open the session it sends to. */
export const ShownTask = union([TaskState, nul()]);

/** What a caller reads of a task (see `ShownTask`). */
export type ShownTask = Static<typeof ShownTask>;

/** A run's id, made with the run. */
export type RunId = string & { readonly "~scheduler": "run" };

/** A run's id. */
export const RunId = str<RunId>();

/**
 * Where a run stands: waiting to be sent (`queued`), being sent (`sending`), sent and worked on (`running`); then how it
 * ended: answered (`done`), refused or ended without an answer (`failed`), stopped by someone (`stopped`), not sent on
 * purpose (`skipped`), or its outcome is unknown (`uncertain`; never sent again).
 */
export const RunStatus = oneOf("queued", "sending", "running", "done", "failed", "stopped", "skipped", "uncertain");

/** Where a run stands (see `RunStatus`). */
export type RunStatus = Static<typeof RunStatus>;

/** Why a run ended as it did, in a word (`messages.ts` says it in words); `null`: its status says it all. */
export const RunReason = oneOf(
	"muted",
	"overlap",
	"paused",
	"sessionArchived",
	"taskArchived",
	"sessionBusy",
	"sessionRemoved",
	"accessLost",
	"modelGone",
	"refused",
	"noAnswer",
	"sendUnknown",
	"noReport",
);

/** Why a run ended as it did (see `RunReason`). */
export type RunReason = Static<typeof RunReason>;

/**
 * One run of a task: when it was due (`at`), what started it, the session it went to, when it was sent and when it ended
 * (`null`: not yet, or never sent).
 */
export const RunRow = obj({
	run: RunId,
	at: EpochMs,
	cause: oneOf("schedule", "manual"),
	session: SessionId,
	status: RunStatus,
	reason: union([RunReason, nul()]),
	sentAt: union([EpochMs, nul()]),
	endedAt: union([EpochMs, nul()]),
});

/** One run of a task (see `RunRow`). */
export type RunRow = Static<typeof RunRow>;

/**
 * A scheduled task. Read sees it and its runs. Run (Participant) pauses it, resumes it and runs it now, which sends the
 * prompt as set up. Both reach everyone below the task's place, so they count only for who may also open its session
 * (`task` is `null` and `runs` empty otherwise) and send to it (refused otherwise). Edit (Editor) changes what it sends, where and when: who edits it answers for it, and must be let
 * in to send to its session.
 */
export const TaskKind = schedulerPlugin.thing("task", {
	version: 1,
	make: { atLeast: editor },
	input: TaskInput,
	state: { task: ShownTask, runs: arr(RunRow, { max: RUNS_KEPT * 2 }) },
	methods: {
		/** Changes the task (see `TaskChange`), by the caller, who answers for it from then on. */
		update: method(TaskChange),
		/** Pauses it: nothing more is due, and a run still waiting to be sent is skipped. */
		pause: method(),
		/** Resumes it from now: refused once its one time has passed. */
		resume: method(),
		/** Runs it now, quiet hours, a mute and a pause or not; answers the run. Refused while a run is under way. */
		runNow: method(obj({}), obj({ run: RunId })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["task", "runs"], atLeast: viewer },
		run: { label: messages.message("tickRun"), gives: ["read", "pause", "resume", "runNow"], atLeast: participant },
		edit: { label: messages.message("tickEdit"), gives: ["read", "update"], atLeast: editor },
	},
});

/** A scheduled task's id. */
export type TaskId = IdOf<typeof TaskKind>;

/** A scheduled task's id. */
export const TaskId = str<TaskId>();

/** A task's view. */
export const TaskView = schedulerPlugin.view("task");

/** What a scheduled prompt's entry keeps in its session's transcript: its task, its run, and the task's name then. */
export type PromptData = {
	readonly task: TaskId;
	readonly run: RunId;
	readonly name: string;
	readonly prompt: string;
};

/** A scheduled prompt in a session's transcript (see `PromptData`). */
export const ScheduledPrompt = schedulerPlugin.entry<PromptData>("prompt");
