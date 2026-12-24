// What a run needs next, one lease at a time (`own.server.ts`): a queued run's checks and its send, a look at whether a
// running one still runs, a settled one's model put back. Every step ends in a move under its fence.
//
// The send is the one step that can't be taken back. The run is marked `sending` right before it, so whatever happens
// from there it is never sent again: a refusal by the session fails it, any other failure leaves it `uncertain`.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type EpochMs,
	epochNow,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { maySend, maySetModel, placeNow } from "./access.ts";
import { type PromptData, type RunReason, ScheduledPrompt, type StopReason } from "./contract.ts";
import { offered, overrideFor, putOn, sameModel, takeOff, working } from "./override.ts";
import type { Lease, Override, RunMove, SchedulerStore, TaskRecord } from "./own.server.ts";
import { schedulerPlugin } from "./plugin.ts";
import { heldBack, promptBack, takeBack } from "./take-back.ts";

/** How long a lease lasts, in milliseconds: longer than any step may take (`STEP_MS`). */
export const LEASE_MS = 120_000;

/** How long one step may take, in milliseconds: a worker's start and its answer. */
export const STEP_MS = 90_000;

/** How long a send may take once it left, in milliseconds. */
const SEND_MS = 60_000;

/** How long until a run that couldn't go on is tried again, in milliseconds. */
const RETRY_MS = 15_000;

/** How often a running run's session is looked at, and how soon after a look that found it idle, in milliseconds. */
const LOOK_MS = 60_000;
const LOOK_AGAIN_MS = 10_000;

/** How many of a session's newest entries a look reads for the run's answer. */
const LOOK_ENTRIES = 50;

/** How long a run waits for its session before it is passed over, and is followed once sent, in milliseconds. */
const WAIT_MAX = 6 * 3_600_000;
const FOLLOW_MAX = 24 * 3_600_000;

/** No more to do. */
const SETTLED = 0 as EpochMs;

type Store = Reference<typeof SchedulerStore>;

/** Does what run `lease` needs next, in `root` (the server's). A failure is thrown once the run is put off. */
export async function step(store: Store, lease: Lease, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const move = (to: RunMove) => store.move({ run: lease.run, fence: lease.fence, to }, root);
	try {
		if (lease.status === "queued") await start(store, lease, move, root);
		else if (lease.status === "running") await follow(lease, move, root);
		else await restore(lease, move, root);
	} catch (error) {
		// Nothing was sent by what failed (the send settles its own failures). Under a run already moved on, no move lands.
		if (root.abortSignal?.aborted !== true) await putOff(lease, move);
		throw error;
	}
}

type Move = (to: RunMove) => Promise<boolean>;

/** Tries `lease` again a little later, until it waited too long. */
async function putOff(lease: Lease, move: Move): Promise<void> {
	const now = epochNow();
	if (now - lease.madeAt < WAIT_MAX || lease.status === "running") {
		await move({ wakeAt: later(lease.status === "running" ? LOOK_MS : RETRY_MS) });
	} else if (lease.status === "queued") {
		await move(ended("skipped", "sessionBusy", lease.override));
	} else {
		// A model that can't be put back for hours: its session has likely moved on.
		await move({ wakeAt: SETTLED, override: null });
	}
}

/** Checks queued run `lease` and sends it, or ends it for what is in its way. */
async function start(store: Store, lease: Lease, move: Move, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const record = await store.read({ task: lease.task }, root);
	if (record === null) return void (await move({ wakeAt: SETTLED }));
	const {
		author,
		state: { session, prompt, model },
	} = record;
	const end = async (status: "failed" | "skipped", reason: RunReason, stops?: StopReason) => {
		await move({ ...ended(status, reason, lease.override), session });
		if (stops !== undefined) await store.stop({ task: lease.task, reason: stops }, root);
	};
	const things = await root.get(Things, {});
	const name = await things.nameOf({ thing: lease.task }, root);
	// The World holds no row of a thing whose workspace is archived.
	if (name === null || (await things.factsOf({ rows: [lease.task] }, root)).length === 0)
		return end("skipped", "taskArchived");
	const place = await placeNow(session, root);
	if (place === "gone") return end("failed", "sessionRemoved", "sessionRemoved");
	if (place === "archived") return end("skipped", "sessionArchived");
	const may = (await maySend(author, session, root)) && (model === null || (await maySetModel(author, session, root)));
	if (!may) return end("failed", "accessLost", "accessLost");
	let override = lease.override;
	if (override !== null && !sameModel(override.to, model)) {
		// The task's model was changed while this run waited: the one it put on goes first.
		await takeOff(session, override, root);
		override = null;
		if (!(await move({ wakeAt: later(LEASE_MS), override }))) return;
	}
	if (model !== null) {
		if (!(await offered(session, model, root))) return end("failed", "modelGone", "modelGone");
		// Nobody's run is moved to another model: it waits its turn.
		if ((await store.overridden({ session, run: lease.run }, root)) || (await working(session, root)))
			return putOff(lease, move);
		if (override === null) {
			const found = await overrideFor(session, model, root);
			if (found === undefined) return putOff(lease, move);
			override = found;
			// Written before it is made: whatever stops the server, it is put back.
			if (override !== null && !(await move({ wakeAt: later(LEASE_MS), session, override }))) return;
		}
		if (override !== null && !(await putOn(session, override, root))) return putOff({ ...lease, override }, move);
	}
	await send(store, lease, { ...record, name, prompt }, override, move, root);
}

/** Sends run `lease`'s prompt, once: from the move to `sending` on, no failure sends it again. */
async function send(
	store: Store,
	lease: Lease,
	{ state: { session }, name, prompt }: TaskRecord & { readonly name: string; readonly prompt: string },
	override: Override | null,
	move: Move,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	// Its worker started first: a session that can't start is tried again, as nothing was sent.
	const control = await root.get(SessionControl, { session });
	await control.answer({}, root);
	if (!(await move({ status: "sending", wakeAt: later(LEASE_MS), session, sentAt: epochNow() }))) return;
	const data: PromptData = { task: lease.task, run: lease.run, name, prompt };
	try {
		await control.send(
			{
				text: prompt,
				author: { kind: "plugin", plugin: schedulerPlugin.name, name },
				entry: { kind: ScheduledPrompt.kind, data },
				requestId: lease.run,
				whenBusy: "followUp",
			},
			withAbortSignal(AbortSignal.timeout(SEND_MS), root),
		);
	} catch (error) {
		const refused = isChordError(error, "forbidden") || isChordError(error, "invalid") || isChordError(error, "gone");
		if (!refused) reportError("scheduler: whether a scheduled prompt arrived is unknown", error, BACKGROUND_CONTEXT);
		await move(refused ? ended("failed", "refused", override) : ended("uncertain", "sendUnknown", override));
		return;
	}
	await move({ status: "running", wakeAt: later(LOOK_MS) });
	// Paused, muted or removed while it was on its way: whoever did it found nothing to take back.
	const now = await store.read({ task: lease.task }, root);
	if (now === null) return void (await promptBack(session, lease.run, root));
	const held = heldBack(now.state);
	if (held !== undefined) await takeBack(store, lease.task, held, root);
}

/**
 * Looks whether sent run `lease` still runs. Its worker says how it ended (`RunReports`); a session found idle twice in a
 * row without that (the worker stopped as it ended) leaves it `uncertain`, unless the answer to it is there.
 */
async function follow(lease: Lease, move: Move, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const lost = ended("uncertain", "noReport", lease.override);
	if (epochNow() - (lease.sentAt ?? lease.madeAt) > FOLLOW_MAX) return void (await move(lost));
	// An archived session's work ended.
	if ((await placeNow(lease.session, root)) !== "live") return void (await move(lost));
	const control = await root.get(SessionControl, { session: lease.session });
	const { state, answers } = await control.answer({ entries: LOOK_ENTRIES }, root);
	if (state === "working") return void (await move({ wakeAt: later(LOOK_MS), idle: 0 }));
	if (lease.idle === 0) return void (await move({ wakeAt: later(LOOK_AGAIN_MS), idle: 1 }));
	const name = await (await root.get(Things, {})).nameOf({ thing: lease.task }, root);
	const answer = answers.find(
		({ at, author }) =>
			author?.kind === "plugin" &&
			author.plugin === schedulerPlugin.name &&
			author.name === name &&
			at >= (lease.sentAt ?? lease.madeAt),
	);
	if (answer === undefined) await move(lost);
	else await move({ status: "done", endedAt: answer.at, wakeAt: lease.override === null ? SETTLED : epochNow() });
}

/** Puts back the model run `lease` changed, once nothing runs in its session. */
async function restore(lease: Lease, move: Move, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if (lease.override !== null && (await placeNow(lease.session, root)) === "live") {
		if (await working(lease.session, root)) return putOff(lease, move);
		await takeOff(lease.session, lease.override, root);
	}
	await move({ wakeAt: SETTLED, override: null });
}

/** A run ended as `status` for `reason`, awake while it has a model to put back. */
function ended(status: "failed" | "skipped" | "uncertain", reason: RunReason, override: Override | null): RunMove {
	const now = epochNow();
	return { status, reason, endedAt: now, wakeAt: override === null ? SETTLED : now };
}

/** `ms` milliseconds from now. */
function later(ms: number): EpochMs {
	return (epochNow() + ms) as EpochMs;
}
