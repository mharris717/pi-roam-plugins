// The scheduler's store on the server, serving `SchedulerStore` (`own.server.ts`): one row per task, one per run. A task's
// occurrence is taken and its run written in one commit, so each occurrence has one run whatever stops the server.

import {
	and,
	bool,
	Caller,
	EpochMs,
	eq,
	type FacetHost,
	gt,
	int,
	json,
	lte,
	opt,
	type PiRoamPrincipal,
	query,
	type RowOf,
	SessionId,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	FAILURES_MAX,
	QuietHours,
	RUNS_KEPT,
	RunId,
	type RunReason,
	type RunRow,
	type RunStatus,
	Schedule,
	type StopReason,
	TaskId,
	type TaskState,
} from "./contract.ts";
import { type Lease, Override, SchedulerStore, type TaskRecord } from "./own.server.ts";
import { schedulerPlugin } from "./plugin.ts";
import { nextRun, planOf } from "./schedule.ts";

/** A task's columns (see `Tasks`). */
const TASK_COLUMNS = {
	task: TaskId,
	session: SessionId,
	prompt: str(),
	schedule: json(Schedule, { version: 1 }),
	timezone: str(),
	quietHours: opt(json(QuietHours, { version: 1 })),
	model: opt(json(ModelChoice, { version: 1 })),
	enabled: bool(),
	muted: bool(),
	stopped: opt(str<StopReason>()),
	nextAt: EpochMs,
	anchor: EpochMs,
	author: json(Caller, { version: 1 }),
	rev: int(),
};

/** One row per task. `nextAt` 0: none. `by_next`: the first due; `by_session`: a removed session's. */
const Tasks = schedulerPlugin.table("tasks", {
	version: 1,
	columns: TASK_COLUMNS,
	key: ["task"],
	indexes: { by_next: ["nextAt"], by_session: ["session"] },
});

/** A run's columns (see `Runs`). */
const RUN_COLUMNS = {
	run: RunId,
	task: TaskId,
	session: SessionId,
	at: EpochMs,
	cause: str<RunRow["cause"]>(),
	status: str<RunStatus>(),
	reason: opt(str<RunReason>()),
	madeAt: EpochMs,
	sentAt: opt(EpochMs),
	endedAt: opt(EpochMs),
	fence: int(),
	wakeAt: EpochMs,
	idle: int(),
	override: opt(json(Override, { version: 1 })),
};

/**
 * One row per run, its id in the order they were made. `wakeAt` 0: nothing more to do. `by_task`: a task's; `by_wake`:
 * the first needing something; `by_session`: a session's.
 */
const Runs = schedulerPlugin.table("runs", {
	version: 1,
	columns: RUN_COLUMNS,
	key: ["run"],
	indexes: { by_task: ["task", "run"], by_wake: ["wakeAt"], by_session: ["session", "run"] },
});

type StoredTask = RowOf<typeof TASK_COLUMNS>;
type StoredRun = RowOf<typeof RUN_COLUMNS>;

/** How many tasks one `claim` takes: a commit stays short. */
const CLAIM_MAX = 50;

/** No time: a column's 0. */
const NEVER = 0 as EpochMs;

/** Whether a run in `status` is under way: a task has one at a time. */
function underWay(status: RunStatus): boolean {
	return status === "queued" || status === "sending" || status === "running";
}

/** Serves `SchedulerStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SchedulerStore, (_params, self) => {
		const tasks = self.table(Tasks);
		const runs = self.table(Runs);
		const newestOf = (task: TaskId) =>
			query(Runs)
				.where((row) => eq(row.task, task))
				.orderBy((row) => row.run, "desc");
		/** Every run of `task`, the newest first (at most what is kept and the few not yet cleared). */
		const runsOf = async (tx: Tx, task: TaskId): Promise<readonly StoredRun[]> =>
			(await tx.page(runs, newestOf(task), RUNS_KEPT * 4)).items;
		/** Clears `task`'s settled runs past the newest `RUNS_KEPT`, one more just made. */
		const trim = (tx: Tx, kept: readonly StoredRun[]) => {
			for (const old of kept.slice(RUNS_KEPT - 1)) if (old.wakeAt === NEVER) tx.delete(runs, { run: old.run });
		};
		/** Ends `row`, still waiting to be sent, for `reason`; a model to put back keeps it awake. */
		const drop = (tx: Tx, row: StoredRun, reason: RunReason, now: EpochMs) =>
			tx.put(runs, {
				...row,
				fence: row.fence + 1,
				status: "skipped",
				reason,
				endedAt: now,
				...settled(row, now),
			});
		/** Writes a run of `task` due at `at`: none while one is under way and it was asked by hand, a skipped one for an occurrence. */
		const add = async (
			tx: Tx,
			task: StoredTask,
			made: { readonly run: RunId; readonly at: EpochMs; readonly now: EpochMs; readonly cause: RunRow["cause"] },
		): Promise<"made" | "active"> => {
			const kept = await runsOf(tx, task.task);
			const active = kept.some((row) => underWay(row.status));
			const byHand = made.cause === "manual";
			if (active && byHand) return "active";
			trim(tx, kept);
			const skipped: RunReason | undefined = active ? "overlap" : task.muted && !byHand ? "muted" : undefined;
			tx.put(runs, {
				run: made.run,
				task: task.task,
				session: task.session,
				at: made.at,
				cause: made.cause,
				madeAt: made.now,
				fence: 0,
				idle: 0,
				...(skipped === undefined
					? { status: "queued", wakeAt: made.now }
					: { status: "skipped", reason: skipped, endedAt: made.now, wakeAt: NEVER }),
			});
			return active ? "active" : "made";
		};
		/**
		 * Stops `task` once its last `FAILURES_MAX` runs since it was set or resumed failed: nobody may be looking. Run
		 * `failed` fails in this transaction, whose reads don't see its writes.
		 */
		const giveUp = async (tx: Tx, task: TaskId, failed: RunId) => {
			const row = await tx.get(tasks, { task });
			if (row === undefined || row.stopped !== undefined || !row.enabled) return;
			// A run that was never sent, or stopped by someone, says nothing either way.
			const last = (await runsOf(tx, task))
				.filter(({ madeAt }) => madeAt >= row.anchor)
				.map(({ run, status }) => (run === failed ? "failed" : status))
				.filter((status) => status === "failed" || status === "done")
				.slice(0, FAILURES_MAX);
			if (last.length === FAILURES_MAX && last.every((status) => status === "failed"))
				tx.put(tasks, stopped(row, "failing"));
		};
		return {
			tasks: self.queries(
				tasks,
				{
					map: stateOf,
					reads: [
						"session",
						"prompt",
						"schedule",
						"timezone",
						"quietHours",
						"model",
						"enabled",
						"muted",
						"stopped",
						"nextAt",
					],
				},
				{ one: ({ task }: { task: TaskId }) => query(Tasks).where((row) => eq(row.task, task)) },
			),
			runs: self.queries(
				runs,
				{
					map: ({ run, at, cause, session, status, reason, sentAt, endedAt }) => ({
						run,
						at,
						cause,
						session,
						status,
						reason: reason ?? null,
						sentAt: sentAt ?? null,
						endedAt: endedAt ?? null,
					}),
					reads: ["run", "at", "cause", "session", "status", "reason", "sentAt", "endedAt"],
				},
				{ ofTask: ({ task }: { task: TaskId }) => newestOf(task) },
			),
			dueTasks: self.queries(
				tasks,
				{ map: ({ nextAt }) => nextAt, reads: ["nextAt"] },
				{
					next: (_none: Readonly<Record<never, never>>) =>
						query(Tasks)
							.where((row) => gt(row.nextAt, NEVER))
							.orderBy((row) => row.nextAt, "asc"),
				},
			),
			dueRuns: self.queries(
				runs,
				{ map: ({ wakeAt }) => wakeAt, reads: ["wakeAt"] },
				{
					waking: (_none: Readonly<Record<never, never>>) =>
						query(Runs)
							.where((row) => gt(row.wakeAt, NEVER))
							.orderBy((row) => row.wakeAt, "asc"),
				},
			),
			create: ({ record }, ctx) =>
				self.tx(async (tx) => {
					tx.put(tasks, rowOf(record));
					return null;
				}, ctx),
			read: ({ task }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(tasks, { task });
					return row === undefined ? null : recordOf(row);
				}, ctx),
			save: ({ record, drop: dropping }, ctx) =>
				self.tx(async (tx) => {
					const { task, rev } = record;
					if ((await tx.get(tasks, { task }))?.rev !== rev) return false;
					if (dropping) {
						const now = Date.now() as EpochMs;
						for (const row of await runsOf(tx, task)) if (row.status === "queued") drop(tx, row, "paused", now);
					}
					tx.put(tasks, rowOf({ ...record, rev: rev + 1 }));
					return true;
				}, ctx),
			stop: ({ task, reason }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(tasks, { task });
					if (row !== undefined) tx.put(tasks, stopped(row, reason));
					return null;
				}, ctx),
			claim: ({ now }, ctx) =>
				self.tx(async (tx) => {
					const due = await tx.page(
						tasks,
						query(Tasks)
							.where((row) => and(gt(row.nextAt, NEVER), lte(row.nextAt, now)))
							.orderBy((row) => row.nextAt, "asc"),
						CLAIM_MAX,
					);
					for (const row of due.items) {
						// However many came due meanwhile (the server was down), one run, and the next is ahead.
						await add(tx, row, { run: uuidv7() as RunId, at: row.nextAt, now, cause: "schedule" });
						const next = nextOf(row, now);
						tx.put(
							tasks,
							next === null ? stopped(row, "finished") : { ...row, nextAt: next as EpochMs, rev: row.rev + 1 },
						);
					}
					return due.items.length === CLAIM_MAX;
				}, ctx),
			runNow: ({ task, run, now }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(tasks, { task });
					return row === undefined ? "gone" : add(tx, row, { run, at: now, now, cause: "manual" });
				}, ctx),
			lease: ({ now, until, max }, ctx) =>
				self.tx(async (tx) => {
					const waking = await tx.page(
						runs,
						query(Runs)
							.where((row) => and(gt(row.wakeAt, NEVER), lte(row.wakeAt, now)))
							.orderBy((row) => row.wakeAt, "asc"),
						max,
					);
					const leases: Lease[] = [];
					for (const row of waking.items) {
						const fence = row.fence + 1;
						if (row.status === "sending") {
							// Whoever was sending it is gone: it may have arrived, so it is never sent again.
							tx.put(runs, {
								...row,
								fence,
								status: "uncertain",
								reason: "sendUnknown",
								endedAt: now,
								...settled(row, now),
							});
							continue;
						}
						tx.put(runs, { ...row, fence, wakeAt: until });
						const { run, task, session, status, madeAt, sentAt, idle, override } = row;
						leases.push({
							run,
							task,
							session,
							status,
							fence,
							madeAt,
							sentAt: sentAt ?? null,
							idle,
							override: override ?? null,
						});
					}
					return leases;
				}, ctx),
			move: ({ run, fence, to }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { run });
					if (row === undefined || row.fence !== fence) return false;
					const { override, ...rest } = to;
					const { override: held, ...kept } = row;
					const left = override === undefined ? held : (override ?? undefined);
					const next: StoredRun = { ...kept, ...rest, ...(left === undefined ? {} : { override: left }) };
					// A forgotten task's run stays only while it has a model to put back.
					if (next.wakeAt === NEVER && (await tx.get(tasks, { task: row.task })) === undefined) {
						tx.delete(runs, { run });
					} else tx.put(runs, next);
					if (to.status === "failed") await giveUp(tx, row.task, run);
					return true;
				}, ctx),
			report: ({ run, session, status, now }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { run });
					if (row === undefined || row.session !== session) return false;
					if (row.status !== "sending" && row.status !== "running" && row.status !== "uncertain") return false;
					const { reason: _unknown, ...known } = row;
					tx.put(runs, {
						...known,
						fence: row.fence + 1,
						status,
						...(status === "failed" ? { reason: "noAnswer" as const } : {}),
						endedAt: now,
						...settled(row, now),
					});
					if (status === "failed") await giveUp(tx, row.task, run);
					return true;
				}, ctx),
			sent: ({ task }, ctx) =>
				self.tx(
					async (tx) =>
						(await runsOf(tx, task))
							.filter(({ status }) => status === "sending" || status === "running")
							.map(({ run, session, cause }) => ({ run, session, cause })),
					ctx,
				),
			takenBack: ({ run, reason }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { run });
					// Found idle meanwhile, it may be given up as uncertain already.
					if (row === undefined || !(underWay(row.status) || row.status === "uncertain")) return null;
					const { sentAt: _never, ...unsent } = row;
					drop(tx, unsent, reason, Date.now() as EpochMs);
					return null;
				}, ctx),
			atWork: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const newest = await tx.page(
						runs,
						query(Runs)
							.where((row) => eq(row.session, session))
							.orderBy((row) => row.run, "desc"),
						RUNS_KEPT,
					);
					return newest.items.some(({ status }) => status === "sending" || status === "running");
				}, ctx),
			overridden: ({ session, run }, ctx) =>
				self.tx(async (tx) => {
					const awake = await tx.page(
						runs,
						query(Runs)
							.where((row) => gt(row.wakeAt, NEVER))
							.orderBy((row) => row.wakeAt, "asc"),
						500,
					);
					return awake.items.some(
						(row) => row.session === session && row.run !== run && row.override !== undefined,
					);
				}, ctx),
			forget: ({ task }, ctx) =>
				self.tx(async (tx) => {
					const now = Date.now() as EpochMs;
					for (const row of await runsOf(tx, task)) {
						if (row.override === undefined) tx.delete(runs, { run: row.run });
						else if (row.status === "queued") drop(tx, row, "paused", now);
					}
					tx.delete(tasks, { task });
					return null;
				}, ctx),
			sessionGone: ({ session, now }, ctx) =>
				self.tx(async (tx) => {
					const sending = await tx.page(
						tasks,
						query(Tasks).where((row) => eq(row.session, session)),
						1000,
					);
					for (const row of sending.items) tx.put(tasks, stopped(row, "sessionRemoved"));
					const sent = await tx.page(
						runs,
						query(Runs).where((row) => eq(row.session, session)),
						5000,
					);
					for (const row of sent.items) {
						if (row.wakeAt === NEVER) continue;
						const { override: _gone, ...rest } = row;
						// Nothing left to put a model back in.
						tx.put(runs, {
							...rest,
							fence: row.fence + 1,
							wakeAt: NEVER,
							...(underWay(row.status)
								? { status: "failed" as const, reason: "sessionRemoved" as const, endedAt: now }
								: {}),
						});
					}
					return null;
				}, ctx),
		};
	});
}

/** What a run ending at `now` still needs: its model put back, at once, or nothing. */
function settled(row: StoredRun, now: EpochMs): { readonly wakeAt: EpochMs } {
	return { wakeAt: row.override === undefined ? NEVER : now };
}

/** `row` stopped by itself for `reason`. */
function stopped(row: StoredTask, reason: StopReason): StoredTask {
	return { ...row, enabled: false, stopped: reason, nextAt: NEVER, rev: row.rev + 1 };
}

/** The time after `now` task `row` runs next; `null`: never again (also a zone this server no longer knows). */
function nextOf(row: StoredTask, now: number): number | null {
	try {
		return nextRun(planOf(row.schedule, row.timezone, row.quietHours ?? null, row.anchor), now);
	} catch {
		return null;
	}
}

/** Task `row` as its page shows it. */
function stateOf(row: Omit<StoredTask, "task" | "anchor" | "author" | "rev">): TaskState {
	return {
		session: row.session,
		prompt: row.prompt,
		schedule: row.schedule,
		timezone: row.timezone,
		quietHours: row.quietHours ?? null,
		model: row.model ?? null,
		enabled: row.enabled,
		muted: row.muted,
		nextAt: row.nextAt === NEVER ? null : row.nextAt,
		stopped: row.stopped ?? null,
	};
}

/** Task `row` as its record. */
function recordOf(row: StoredTask): TaskRecord {
	return { task: row.task, state: stateOf(row), author: row.author, anchor: row.anchor, rev: row.rev };
}

/** `record` as its row. */
function rowOf({ task, state, author, anchor, rev }: TaskRecord): StoredTask {
	const { quietHours, model, stopped: reason, nextAt, ...rest } = state;
	return {
		task,
		...rest,
		nextAt: nextAt ?? NEVER,
		...(quietHours === null ? {} : { quietHours }),
		...(model === null ? {} : { model }),
		...(reason === null ? {} : { stopped: reason }),
		author,
		anchor,
		rev,
	};
}
