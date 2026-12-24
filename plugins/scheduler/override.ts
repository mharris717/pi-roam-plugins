// A task's model, put on its session's main conversation for the run and taken off again. A session has one model at a
// time and no send names its own, so the change waits until nothing runs there, is written down before it is made (what
// to put back, on the run), and is undone once the run ended, unless someone chose another model meanwhile.

import {
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	ThingsList,
	until,
	type Watchable,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import type { Override } from "./own.server.ts";

/** How long a session's worker has to say it took a model over, in milliseconds. */
const TAKEN_MS = 20_000;

/** Whether session `session`'s agents are offered `model` now, read in `root` (the server's). */
export async function offered(session: SessionId, model: ModelChoice, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const list = await root.get(SessionModels, { workspace: session, agents: "own" });
	try {
		return await listOffers(list, model, root);
	} finally {
		list.release();
	}
}

/** Whether a conversation of session `session` works now: its main one, asked of its worker (started if down). */
export async function working(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return (await (await root.get(SessionControl, { session })).answer({}, root)).state === "working";
}

/**
 * What putting `model` on session `session`'s main conversation would change: `null`, nothing: it uses it already;
 * `undefined`: its main conversation isn't known yet.
 */
export function overrideFor(
	session: SessionId,
	model: ModelChoice,
	root: Ctx<PiRoamPrincipal>,
): Promise<Override | null | undefined> {
	return withAgent(session, root, async (agent) => {
		const conversation = await now(agent.main, root);
		if (conversation === null) return undefined;
		const from = await choiceOf(agent, conversation, root);
		return sameModel(from, model) ? null : { conversation, from, to: model };
	});
}

/** Puts `override` on session `session`; `true` once its worker uses it. */
export function putOn(
	session: SessionId,
	{ conversation, to }: Override,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	return withAgent(session, root, async (agent) => {
		if (!sameModel(await choiceOf(agent, conversation, root), to)) await choose(agent, conversation, to, root);
		const taken = withAbortSignal(AbortSignal.timeout(TAKEN_MS), root);
		try {
			await until(
				agent.conversations,
				({ rows }) => {
					// The level is the harness's to clamp: the model alone says it was taken over.
					const model = rows.find((row) => row.conversation === conversation)?.model;
					return model?.provider === to.provider && model.model === to.model;
				},
				taken,
			);
			return true;
		} catch (error) {
			if (root.abortSignal?.aborted === true) throw error;
			return false;
		}
	});
}

/** Takes `override` off session `session` again, unless another model was chosen there meanwhile. */
export function takeOff(
	session: SessionId,
	{ conversation, from, to }: Override,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	return withAgent(session, root, async (agent) => {
		if (sameModel(await choiceOf(agent, conversation, root), to)) await choose(agent, conversation, from, root);
	});
}

type Agent = Reference<typeof AgentKind.contract>;

/** `read` of session `session`'s agent thing, held for it. */
async function withAgent<T>(
	session: SessionId,
	root: Ctx<PiRoamPrincipal>,
	read: (agent: Agent) => Promise<T>,
): Promise<T> {
	const list = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	let thing: ReturnType<typeof idOf<typeof AgentKind>>;
	try {
		const row = (await now(list.list, root)).rows.find(({ from }) => from === null);
		thing = row === undefined ? undefined : idOf(AgentKind, row);
	} finally {
		list.release();
	}
	if (thing === undefined) throw new Error(`scheduler: session ${session} has no agent thing`);
	const agent = await root.get(AgentKind.contract, { workspace: session, thing });
	try {
		return await read(agent);
	} finally {
		agent.release();
	}
}

/** The model conversation `conversation` is set to use: its own choice, else the session's. */
async function choiceOf(
	agent: Agent,
	conversation: ConversationKey,
	root: Ctx<PiRoamPrincipal>,
): Promise<ModelChoice | null> {
	const { rows } = await now(agent.settings, root);
	return rows.find((row) => row.conversation === conversation)?.model ?? (await now(agent.model, root));
}

/** Sets conversation `conversation`'s model to `model`. */
async function choose(
	agent: Agent,
	conversation: ConversationKey,
	model: ModelChoice | null,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const configure = withTicks(agent, "configure");
	if (configure === undefined) throw new Error("scheduler: the server may not configure this session's agent");
	await configure.setModel({ conversation, model }, root);
}

/** A member's value now: followed for one look, then let go. */
async function now<T>(member: Watchable<T>, root: Ctx<PiRoamPrincipal>): Promise<T> {
	const watched = await member.watch(root);
	const { value } = watched;
	await watched.stop();
	return value;
}

/** Whether two choices name the same model at the same level. */
export function sameModel(a: ModelChoice | null, b: ModelChoice | null): boolean {
	return a?.provider === b?.provider && a?.model === b?.model && a?.thinking === b?.thinking;
}
