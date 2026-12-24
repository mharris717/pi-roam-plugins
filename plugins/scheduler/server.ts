// The scheduler plugin on the server: the scheduled task kind, its store, the clock that runs what is due, and the
// reports of the sessions' workers. A task's input is checked where it is written: its schedule read and shown to run at
// least once, its session one its author may send to, its model offered there.

import { isDeepStrictEqual } from "node:util";
import {
	type Admit,
	allow,
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	constant,
	defineFacet,
	deny,
	type EpochMs,
	epochNow,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { authorOf, checkHand, checkSession, maySetModel, openedSession } from "./access.ts";
import { RUNS_KEPT, type RunId, type RunRow, type TaskChange, TaskKind, type TaskState } from "./contract.ts";
import { serveEngine } from "./engine.ts";
import { messages } from "./messages.ts";
import { offered } from "./override.ts";
import { SchedulerStore, type TaskRecord, TaskSession } from "./own.server.ts";
import { RunReports } from "./own.ts";
import { nextRun, planOf, ScheduleError, settledAt } from "./schedule.ts";
import { serveStore } from "./store.ts";
import { heldBack, takeBack } from "./take-back.ts";

export default defineFacet((host, self) => {
	serveStore(host);
	serveEngine(host);
	serveReports(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(SchedulerStore, {})).sessionGone({ session, now: epochNow() }, ctx);
	});
	host.serve(TaskSession, ({ task }, self) => {
		const row = self.liveQuery(self.get(SchedulerStore, {}).tasks.one, { task }, { first: 1 });
		let session = NO_TASK.session;
		return {
			session: self.derive([row], ([{ rows }]) => {
				session = rows[0]?.session ?? session;
				return session;
			}),
		};
	});
	thingServer(host, TaskKind, {
		implement: ({ thing, caller, granted, self }) => {
			const store = self.get(SchedulerStore, {});
			const runtime = self.registry(ServerRuntime);
			/**
			 * Writes `change` of the task as it is, again when something else wrote it meanwhile. `drop`: its runs still
			 * waiting to be sent are skipped. Of one that is paused or muted then, those that wait in their session too.
			 */
			const write = async (
				change: (record: TaskRecord) => TaskRecord | Promise<TaskRecord>,
				drop: boolean,
				ctx: Ctx<PiRoamPrincipal>,
			): Promise<null> => {
				for (;;) {
					const record = await store.read({ task: thing }, ctx);
					if (record === null) throw gone(thing);
					const next = await change(record);
					if (!(await store.save({ record: next, drop }, ctx))) continue;
					// Paused by hand counts as that also where it had stopped by itself.
					const held = drop ? "paused" : heldBack(next.state);
					if (held !== undefined) await asServer((root) => takeBack(store, thing, held, root));
					return null;
				}
			};
			const edits = granted.has("edit");
			/**
			 * `fn` as the server, to its end whatever becomes of the call: the host ends a call's context inside a commit
			 * when the caller's role moves, and what `fn` holds can't be let go there.
			 */
			const asServer = <T>(fn: (root: Ctx<PiRoamPrincipal>) => Promise<T>) =>
				runtime.value.host.root(fn, BACKGROUND_CONTEXT);
			/**
			 * The task as the caller sees it (`NO_TASK` before its row is read): `null` for who neither edits it nor may
			 * open its session. Its row goes with the thing, right before its page does: shown as it was.
			 */
			const seen = () => {
				const row = self.liveQuery(store.tasks.one, { task: thing }, { first: 1 });
				const opened =
					edits || caller.kind === "server"
						? constant(null)
						: openedSession(caller, thing, self, () => runtime.value.host);
				let shown = NO_TASK;
				return self.derive([row, opened], ([{ rows }, at]) => {
					shown = rows[0] ?? shown;
					return at === null || at === shown.session ? shown : null;
				});
			};
			return {
				task: seen,
				runs: () => {
					const rows = self.liveQuery(store.runs.ofTask, { task: thing }, { first: RUNS_KEPT });
					return self.derive([rows, seen()], ([{ rows }, task]) => (task === null ? NO_RUNS : rows));
				},
				update: (change, ctx) =>
					write(
						(record) => changed(record, change, caller, asServer),
						// Paused by an edit as by Pause.
						change.enabled === false,
						ctx,
					),
				pause: (ctx) =>
					write(
						async (record) => {
							// Its editors may always stop it, wherever it sends.
							if (!edits) await asServer((root) => checkHand(caller, record.state.session, edits, root));
							// A task that stopped by itself keeps saying why.
							return { ...record, state: { ...record.state, enabled: false, nextAt: null } };
						},
						true,
						ctx,
					),
				resume: (ctx) =>
					write(
						async (record) => {
							await asServer((root) => checkHand(caller, record.state.session, edits, root));
							return timed({ ...record, state: { ...record.state, enabled: true } });
						},
						false,
						ctx,
					),
				runNow: async (_none, ctx) => {
					const record = await store.read({ task: thing }, ctx);
					if (record === null) throw gone(thing);
					await asServer((root) => checkHand(caller, record.state.session, edits, root));
					const run = uuidv7() as RunId;
					const made = await store.runNow({ task: thing, run, now: epochNow() }, ctx);
					if (made === "gone") throw gone(thing);
					if (made === "active")
						throw invalid("args", "scheduler: a run of this task is under way", {
							message: messages.message("active"),
						});
					return { run };
				},
			};
		},
		/** A new task: checked and written before the commit that makes it. */
		making: async ({ thing, input, by }, ctx) => {
			const { quietHours, model, enabled, muted, ...rest } = input;
			const author = authorOf(by);
			const record = timed({
				task: thing,
				state: {
					...rest,
					quietHours: quietHours ?? null,
					model: model ?? null,
					enabled: enabled ?? true,
					muted: muted ?? false,
					nextAt: null,
					stopped: null,
				},
				author,
				anchor: epochNow(),
				rev: 0,
			});
			// Making runs as the server.
			await checkSession(author, input.session, ctx);
			const store = await ctx.get(SchedulerStore, {});
			// Prompts nobody watches would otherwise multiply.
			if (author.kind === "agent" && (await store.atWork({ session: author.session }, ctx)))
				throw forbidden("scheduler: a scheduled run may not make scheduled tasks; change the ones there are", {
					message: messages.message("scheduledRun"),
				});
			if (model !== undefined) await checkModel(author, record.state, ctx);
			await store.create({ record }, ctx);
		},
		/** Its rows go with it; safe to repeat. */
		deleted: async (thing, ctx) => {
			const store = await ctx.get(SchedulerStore, {});
			await takeBack(store, thing, "paused", ctx, { removed: true });
			await store.forget({ task: thing }, ctx);
		},
	});
});

/** The run log of a task whose session the caller may not open. */
const NO_RUNS: RunRow[] = [];

/** What a task's page shows before its row is read. */
const NO_TASK: TaskState = {
	session: "" as SessionId,
	prompt: "",
	schedule: { kind: "every", minutes: 1 },
	timezone: "UTC",
	quietHours: null,
	model: null,
	enabled: false,
	muted: false,
	nextAt: null,
	stopped: null,
};

/**
 * `record` with `change` made by `caller`, who answers for it from then on, checked as a new one is. Its next time moves
 * only when what decides it did: a run put off to the end of the quiet hours stays put off through another edit.
 */
async function changed(
	record: TaskRecord,
	change: TaskChange,
	caller: Caller,
	asServer: (check: (root: Ctx<PiRoamPrincipal>) => Promise<void>) => Promise<void>,
): Promise<TaskRecord> {
	// What is left out stays: a key given as undefined too.
	const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as TaskChange;
	const state: TaskState = { ...record.state, ...given };
	await asServer(async (root) => {
		await checkSession(caller, state.session, root);
		if (state.model !== null) await checkModel(caller, state, root);
	});
	const next = { ...record, state, author: caller };
	// A form sends every field: only what it changed counts.
	const differs = (...fields: readonly (keyof TaskChange)[]) =>
		fields.some((field) => !isDeepStrictEqual(state[field], record.state[field]));
	const moves = differs("schedule", "timezone", "quietHours", "enabled");
	// What stopped it may be what was changed.
	const freed = record.state.stopped !== null && differs("session", "model");
	return moves || freed ? timed(next) : next;
}

/**
 * `record` with its next time from now, its interval counted from now: refused for a schedule that can't be read or
 * never runs again. A paused one is checked all the same, with no next time.
 */
function timed(record: TaskRecord): TaskRecord {
	const now = epochNow();
	const schedule = scheduled(() => settledAt(record.state.schedule, now));
	const state = { ...record.state, schedule };
	const nextAt = scheduled(() => {
		const next = nextRun(planOf(state.schedule, state.timezone, state.quietHours, now), now);
		if (next !== null) return next as EpochMs;
		// Without its quiet hours it would run: they are what never lets it.
		const alone = nextRun(planOf(state.schedule, state.timezone, null, now), now);
		if (state.schedule.kind === "once" && alone === null)
			throw new ScheduleError("past", `"${state.schedule.at}" has passed`);
		throw new ScheduleError("never", "this schedule never runs");
	});
	return { ...record, anchor: now, state: { ...state, nextAt: state.enabled ? nextAt : null, stopped: null } };
}

/** `read`'s answer, a schedule's problem as a refusal people and agents can read. */
function scheduled<T>(read: () => T): T {
	try {
		return read();
	} catch (error) {
		if (!(error instanceof ScheduleError)) throw error;
		throw invalid("args", `scheduler: ${error.message}`, { message: messages.message(error.problem) });
	}
}

/**
 * Refuses `state`'s model unless `author` may change its session's model and the session's agents are offered it, asked
 * in `root` (the server's).
 */
async function checkModel(author: Caller, { session, model }: TaskState, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if (model === null) return;
	if (!(await maySetModel(author, session, root)))
		throw forbidden(`scheduler: you may not change the model of session ${session}`, {
			message: messages.message("noConfigure"),
		});
	if (await offered(session, model, root)) return;
	throw invalid("args", `scheduler: model ${model.model} of ${model.provider} is not offered to session ${session}`, {
		message: messages.message("modelNotOffered"),
	});
}

/** The refusal of a task that went away under its caller. */
function gone(task: string): Error {
	return invalid("args", `scheduler: ${task} is gone`, { message: messages.message("taskGone") });
}

/** A session's worker says how its runs ended, for its own session alone. */
const workersOnly: Admit<typeof RunReports, PiRoamPrincipal> = (_params, principal) =>
	constant(
		principal.kind === "worker"
			? allow({ session: principal.session })
			: deny("scheduler: only a session's worker reports its runs"),
	);

/** Serves `RunReports` on `host`. */
function serveReports(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		RunReports,
		(_params, _principal, { session }, self) => {
			const store = self.get(SchedulerStore, {});
			return {
				ended: async ({ run, status }, ctx) => {
					await store.report({ run, session, status, now: epochNow() }, ctx);
					return null;
				},
			};
		},
		{ admit: workersOnly },
	);
}
