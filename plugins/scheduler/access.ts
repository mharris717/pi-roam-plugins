// Who a task sends for. A prompt goes to its session as the server, which every session lets in, so the scheduler asks
// first whether whoever set the task up may send there themselves: when a task is made or changed, and again before each
// send, as roles change meanwhile.

import {
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	callerKeyOf,
	forbidden,
	type Host,
	type PiRoamPrincipal,
	reportError,
	type Self,
	type SessionId,
	type Source,
	until,
	type Watchable,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import type { TaskId } from "./contract.ts";
import { messages } from "./messages.ts";
import { TaskSession } from "./own.server.ts";

/** Who answers for a task `source` made: a person or a session's agent; other plugins' server code is the server. */
export function authorOf(source: Source): Caller {
	return source.kind === "person" || source.kind === "agent" ? source : { kind: "server" };
}

/**
 * Whether `author` may send to session `session` now, read in `root` (the server's): a person let in to send to its
 * agents; an agent in its own session, or where it is Admin (Share, Admin's alone, in its answer there).
 */
export async function maySend(author: Caller, session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	if (author.kind === "server") return true;
	if (author.kind === "agent") {
		if (author.session === session) return true;
		const callerKey = callerKeyOf(author);
		const answer = await (await root.get(Things, {})).answerOf(
			{ workspace: session, thing: session, callerKey },
			root,
		);
		return answer?.ticks.includes("share") === true;
	}
	return holds(author, session, "send", root);
}

/** Whether `author` may change session `session`'s model now, as a task with a model of its own does for each run. */
export async function maySetModel(author: Caller, session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return author.kind === "server" || holds(author, session, "configure", root);
}

/** Whether `party` holds `tick` on session `session`'s agents now. */
async function holds(
	party: Exclude<Caller, { readonly kind: "server" }>,
	session: SessionId,
	tick: "send" | "configure",
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf(party) });
	try {
		return (await until(access.answer, () => true, root))?.ticks.includes(tick) === true;
	} finally {
		access.release();
	}
}

/**
 * The session task `task` sends to while `caller` may open it (read its transcript), else `""`; live as either changes.
 * It names the session, as a task's row may already say another one. An object's `self` follows it, looked up on `host`
 * as the server.
 */
export function openedSession(
	caller: Exclude<Caller, { readonly kind: "server" }>,
	task: TaskId,
	self: Pick<Self<PiRoamPrincipal>, "follow">,
	host: () => Pick<Host<PiRoamPrincipal>, "root">,
): Watchable<SessionId | ""> {
	return self.follow<SessionId | "">(async (observer, context) => {
		// A lifetime of its own, ended a turn later: the host ends `context` inside a commit when the caller's role
		// moves, and what the look-up holds can't be let go there (it throws where nothing catches it).
		const { context: lifetime, cancel } = withCancel(BACKGROUND_CONTEXT);
		const end = () => void setImmediate(cancel);
		if (context.abortSignal?.aborted === true) end();
		else context.abortSignal?.addEventListener("abort", end, { once: true });
		const first = Promise.withResolvers<SessionId | "">();
		let last: SessionId | "" | undefined;
		const say = (value: SessionId | "") => {
			if (value === last || context.abortSignal?.aborted === true) return;
			if (last === undefined) first.resolve(value);
			else observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, context);
			last = value;
		};
		host()
			.root((root) => openings(caller, task, say, root), lifetime)
			.catch((error: unknown) => {
				first.reject(error);
				if (lifetime.abortSignal?.aborted === true) return;
				// Unknown is not shown.
				if (last !== undefined) say("");
				reportError("scheduler: who may open a task's session was not followed", error, context);
			});
		try {
			return { value: await first.promise, detach: end };
		} catch (error) {
			end();
			throw error;
		}
	});
}

/** Says what `openedSession` answers, now and at each change, until `root` ends. */
async function openings(
	caller: Exclude<Caller, { readonly kind: "server" }>,
	task: TaskId,
	say: (opened: SessionId | "") => void,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const { session } = await root.get(TaskSession, { task });
	for (;;) {
		const at = await until(session, () => true, root);
		const access = await root.get(SessionAccess, { session: at, callerKey: callerKeyOf(caller) });
		const step = withCancel(root);
		try {
			const moved = until(session, (now) => now !== at, step.context);
			const followed = async () => {
				let opens: boolean | undefined;
				for (;;) {
					const answer = await until(access.answer, (now) => mayRead(now) !== opens, step.context);
					opens = mayRead(answer);
					say(opens || (caller.kind === "agent" && caller.session === at) ? at : "");
				}
			};
			await Promise.race([moved, followed()]);
		} finally {
			step.cancel();
			access.release();
		}
	}
}

/** Whether a session's `answer` lets its caller read it. */
const mayRead = (answer: { readonly ticks: readonly string[] } | null) => answer?.ticks.includes("read") === true;

/** Whether workspace `workspace` is live, archived, or gone for good now. */
export async function placeNow(
	workspace: WorkspaceId,
	root: Ctx<PiRoamPrincipal>,
): Promise<"live" | "archived" | "gone"> {
	const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [workspace] }, root);
	return found === undefined ? "gone" : found.archived ? "archived" : "live";
}

/**
 * Refuses `caller` a hand on a task sending to session `session`: whoever is let in below the task's place holds its Run
 * too, so they must be allowed to send there themselves. While the session is archived or gone nobody is, and only who
 * `edits` the task may.
 */
export async function checkHand(
	caller: Caller,
	session: SessionId,
	edits: boolean,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	if ((await placeNow(session, root)) === "live" ? await maySend(caller, session, root) : edits) return;
	throw forbidden("scheduler: you may not send to this task's session", { message: messages.message("noSend") });
}

/** Refuses a task `author` sets up for session `session` unless it is live and they may send there. */
export async function checkSession(author: Caller, session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if ((await placeNow(session, root)) === "live" && (await maySend(author, session, root))) return;
	throw forbidden(`scheduler: you may not send to session ${session}`, { message: messages.message("noSend") });
}
