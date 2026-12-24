// The scheduler's store contract (`SchedulerStore`), for the plugin's own server code only: the tasks as set up and every
// run of theirs. Apart from `store.ts`, which serves it.
//
// A run moves only under its fence. `lease` hands a run that needs something to whoever works on it, with a new fence
// and a time until which it is theirs; `move` writes what became of it, refused once another lease or the session's
// report took the fence. A lease that lapses while a run was `queued` is handed out again, as nothing was sent; one that
// lapses while it was `sending` ends the run `uncertain`, as its prompt may have arrived.

import {
	arr,
	bool,
	Caller,
	EpochMs,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	queries,
	SessionId,
	type Static,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { RunId, RunReason, RunRow, RunStatus, StopReason, TaskId, TaskState } from "./contract.ts";
import { schedulerPlugin } from "./plugin.ts";

/**
 * A task as stored: what its page shows (`state`), who answers for it (`author`: they are let in to send to its session,
 * checked before each send), what its interval counts from (`anchor`), and a number every write moves (`rev`).
 */
export const TaskRecord = obj({
	task: TaskId,
	state: TaskState,
	author: Caller,
	anchor: EpochMs,
	rev: int({ min: 0 }),
});

/** A task as stored (see `TaskRecord`). */
export type TaskRecord = Static<typeof TaskRecord>;

/**
 * The model a run put on its session's main conversation (`to`) and the choice to put back once it ended (`from`;
 * `null`: none of its own).
 */
export const Override = obj({
	conversation: ConversationKey,
	from: union([ModelChoice, nul()]),
	to: ModelChoice,
});

/** The model a run put on its session (see `Override`). */
export type Override = Static<typeof Override>;

/**
 * A run handed out: its fence, when it was made (`madeAt`) and sent, how many looks in a row found its session idle
 * (`idle`), and the model to put back.
 */
export const Lease = obj({
	run: RunId,
	task: TaskId,
	session: SessionId,
	status: RunStatus,
	fence: int(),
	madeAt: EpochMs,
	sentAt: union([EpochMs, nul()]),
	idle: int(),
	override: union([Override, nul()]),
});

/** A run handed out (see `Lease`). */
export type Lease = Static<typeof Lease>;

/** What a move writes: what is left out stays. `wakeAt`: when the run next needs something (`0`: nothing more). */
export const RunMove = obj({
	status: opt(RunStatus),
	reason: opt(RunReason),
	wakeAt: EpochMs,
	session: opt(SessionId),
	sentAt: opt(EpochMs),
	endedAt: opt(EpochMs),
	idle: opt(int()),
	override: opt(union([Override, nul()])),
});

/** What a move writes (see `RunMove`). */
export type RunMove = Static<typeof RunMove>;

/** A run whose prompt is on its way or in its session. */
export const SentRun = obj({ run: RunId, session: SessionId, cause: oneOf("schedule", "manual") });

/** The scheduler's tasks and runs. It checks no caller: the kind's methods and the engine decide. */
export const SchedulerStore = schedulerPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** One task as its page shows it; no row once it is gone. */
		tasks: queries(TaskState, { one: obj({ task: TaskId }) }),
		/** A task's runs, the newest first. */
		runs: queries(RunRow, { ofTask: obj({ task: TaskId }) }),
		/** The first task due (`next`), and the first run needing something (`waking`). */
		dueTasks: queries(EpochMs, { next: obj({}) }),
		dueRuns: queries(EpochMs, { waking: obj({}) }),
		/** Writes a new task. */
		create: method(obj({ record: TaskRecord })),
		/** Task `task` as stored; `null` once it is gone. */
		read: method(obj({ task: TaskId }), union([TaskRecord, nul()])),
		/**
		 * Writes `record` over the task as read at its `rev`; `false`: it changed meanwhile, nothing written. `drop`:
		 * its runs still waiting to be sent are skipped.
		 */
		save: method(obj({ record: TaskRecord, drop: bool() }), bool()),
		/** Stops task `task` by itself, for `reason`. */
		stop: method(obj({ task: TaskId, reason: StopReason })),
		/** Makes a run of every task due at `now` and moves each task to its next time; `true`: more are due. */
		claim: method(obj({ now: EpochMs }), bool()),
		/** Makes a run of task `task` by hand; `active`: one is under way; `gone`: no such task. */
		runNow: method(obj({ task: TaskId, run: RunId, now: EpochMs }), oneOf("made", "active", "gone")),
		/** Hands out runs needing something at `now`, each held until `until` (at most `max`). */
		lease: method(obj({ now: EpochMs, until: EpochMs, max: int({ min: 1 }) }), arr(Lease)),
		/** Writes what became of run `run`, held with `fence`; `false`: it is no longer held so, nothing written. */
		move: method(obj({ run: RunId, fence: int(), to: RunMove }), bool()),
		/**
		 * How the session's worker says run `run` ended: taken once, from the session it went to, also after it was
		 * given up as uncertain.
		 */
		report: method(
			obj({ run: RunId, session: SessionId, status: oneOf("done", "failed", "stopped"), now: EpochMs }),
			bool(),
		),
		/** Task `task`'s runs that are being sent or were sent, and not known to have ended. */
		sent: method(obj({ task: TaskId }), arr(SentRun)),
		/** Ends run `run`, whose prompt was taken back before the agent had it, as skipped for `reason`. */
		takenBack: method(obj({ run: RunId, reason: RunReason })),
		/** Whether session `session` is at work on a run, as far as is known. */
		atWork: method(obj({ session: SessionId }), bool()),
		/** Whether a run other than `run` has a model to put back in session `session`. */
		overridden: method(obj({ session: SessionId, run: RunId }), bool()),
		/** Forgets task `task` and its runs, but those with a model to put back, until it is. Safe to repeat. */
		forget: method(obj({ task: TaskId })),
		/** Stops the tasks sending to session `session`, removed for good, and ends their runs. */
		sessionGone: method(obj({ session: SessionId, now: EpochMs })),
	},
});

/** The session task `task` sends to, live; the last one once the task is gone, `""` for a task never there. */
export const TaskSession = schedulerPlugin.local("task-session", {
	version: 1,
	params: { task: TaskId },
	members: { session: SessionId },
});
