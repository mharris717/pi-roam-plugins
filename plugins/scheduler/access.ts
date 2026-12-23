// Who a task sends for. A prompt goes to its session as the server, which every session lets in, so the scheduler asks
// first whether whoever set the task up may send there themselves: when a task is made or changed, and again before each
// send, as roles change meanwhile.

import {
	type Caller,
	type Ctx,
	callerKeyOf,
	forbidden,
	type PiRoamPrincipal,
	type SessionId,
	type Source,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { messages } from "./messages.ts";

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
	const callerKey = callerKeyOf(author);
	if (author.kind === "agent") {
		if (author.session === session) return true;
		const answer = await (await root.get(Things, {})).answerOf(
			{ workspace: session, thing: session, callerKey },
			root,
		);
		return answer?.ticks.includes("share") === true;
	}
	const access = await root.get(SessionAccess, { session, callerKey });
	try {
		return (await until(access.answer, () => true, root))?.ticks.includes("send") === true;
	} finally {
		access.release();
	}
}

/** Whether workspace `workspace` is live, archived, or gone for good now. */
export async function placeNow(
	workspace: WorkspaceId,
	root: Ctx<PiRoamPrincipal>,
): Promise<"live" | "archived" | "gone"> {
	const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [workspace] }, root);
	return found === undefined ? "gone" : found.archived ? "archived" : "live";
}

/** Refuses a task `author` sets up for session `session` unless it is live and they may send there. */
export async function checkSession(author: Caller, session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<void> {
	if ((await placeNow(session, root)) === "live" && (await maySend(author, session, root))) return;
	throw forbidden(`scheduler: you may not send to session ${session}`, { message: messages.message("noSend") });
}
