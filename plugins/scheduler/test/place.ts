// A real server with the scheduler for its tests: a project of the owner's with a test model provider, sessions in it,
// and tasks made as people make them. Sessions' workers are real; the model is the test provider's.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { drawnInput, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import {
	type PromptData,
	type RunId,
	type RunRow,
	ScheduledPrompt,
	type TaskId,
	type TaskInput,
	TaskKind,
	type TaskState,
} from "../contract.ts";

/** The plugin's directory, as `testServer` loads it. */
export const SCHEDULER = fileURLToPath(new URL("../", import.meta.url));

/** A place to schedule in (see the file's head). */
export type Place = {
	server: TestServer;
	readonly owner: PagePerson;
	readonly home: WorkspaceId;
	readonly model: ModelChoice;
	/** Runs `fn` as trusted server code. */
	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T>;
	/** Runs `fn` as `who`, over a link signed in as them. */
	as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T>;
	/** A new session in the project. */
	session(name: string): Promise<SessionId>;
	/** A task in the project made by `who`: every hour, to `session`, but what `input` says. */
	task(who: PagePerson, name: string, input: Partial<TaskInput> & { readonly session: SessionId }): Promise<TaskId>;
	/** `read` of task `task` held by `who` at the project. */
	held<T>(
		who: PagePerson,
		task: TaskId,
		read: (ref: Awaited<ReturnType<typeof hold>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	): Promise<T>;
	/** Runs task `task` by hand, as the owner; the run. */
	runNow(task: TaskId): Promise<RunId>;
	/** What `session`'s main transcript holds, the oldest first. */
	entries(session: SessionId): Promise<readonly EntryRecord[]>;
	/** The runs whose prompts `session`'s transcript holds, the oldest first. */
	prompts(session: SessionId): Promise<readonly RunId[]>;
	/** Waits until task `task`'s newest run is as `match` says; its runs then. */
	runs(
		task: TaskId,
		match: (newest: RunRow | undefined, all: readonly RunRow[]) => boolean,
	): Promise<readonly RunRow[]>;
	/** Waits until task `task` is as `match` says. */
	state(task: TaskId, match: (state: TaskState) => boolean): Promise<TaskState>;
	/** Stops the server and starts it on the same data. */
	restart(): Promise<void>;
	close(): Promise<void>;
};

const hold = (ctx: Ctx<PiRoamPrincipal>, workspace: WorkspaceId, thing: TaskId) =>
	ctx.get(TaskKind.contract, { workspace, thing });

/** A place whose model answers with `script` in turn. */
export async function place(script: Parameters<typeof testModelProvider>[1]["script"] = ["Done."]): Promise<Place> {
	const folder = ids.folder(await mkdtemp(join(tmpdir(), "scheduler-test-")));
	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER, SCHEDULER], idleMs: 3_000 }, context);
	const owner = await machineOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;
	const home = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const workspace = await things.pi({}, ctx);
		return (await makeWorkspace(things, Project, { workspace, name: "Home", input: { folder }, by }, ctx)).workspace;
	}, context);
	const provider = await testModelProvider(server, { workspace: home, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const made: Place = {
		server,
		owner,
		home,
		model,
		asServer: (fn) => made.server.host.root(fn, context),
		as: async (who, fn) => (await made.server.client(who, context)).root(fn, context),
		session: (name) =>
			made.asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				const args = { workspace: home, name, input: { model }, by };
				return sessionOf((await makeWorkspace(things, SessionWorkspace, args, ctx)).workspace);
			}),
		task: (who, name, input) =>
			made.as(who, async (ctx) => {
				const make = withTicks(await ctx.get(Workspace, { workspace: home }), "make")!;
				const full: TaskInput = {
					prompt: "Say how it goes.",
					schedule: { kind: "every", minutes: 60 },
					timezone: "UTC",
					...input,
				};
				const { thing } = await make.makeThing({ kind: TaskKind.name, name, input: full }, ctx);
				return idOf(TaskKind, { thing, kind: TaskKind.name })!;
			}),
		held: (who, task, read) => made.as(who, async (ctx) => read(await hold(ctx, home, task), ctx)),
		runNow: (task) => made.held(owner, task, async (ref, ctx) => (await ref.runNow!({}, ctx)).run),
		entries: (session) =>
			made.as(owner, async (ctx) => {
				const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const { rows } = await until(things.list, (list) => list.rows.length > 0, ctx);
				const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, rows[0]!)! });
				const conversation = (await until(agent.main, (key) => key !== null, ctx))!;
				const read = withTicks(await ctx.get(AgentConversation, { session, conversation }), "read")!;
				return (await read.entries({ limit: 100, order: "ascending" }, ctx)).items as EntryRecord[];
			}),
		prompts: async (session) =>
			(await made.entries(session))
				.filter(({ kind }) => kind === ScheduledPrompt.kind)
				.map((entry) => (drawnInput(entry)!.data as PromptData).run),
		runs: (task, match) =>
			made.asServer(async (ctx) =>
				until((await hold(ctx, home, task)).runs!, (rows) => match(rows[0], rows), within("the runs", ctx)),
			),
		state: (task, match) =>
			made.asServer(async (ctx) => {
				const shown = await until(
					(await hold(ctx, home, task)).task!,
					(state) => state !== null && match(state),
					within("the task", ctx),
				);
				return shown!;
			}),
		restart: async () => {
			made.server = await made.server.restart(context);
		},
		close: async () => {
			await made.server.close(context);
			await rm(folder, { recursive: true, force: true });
		},
	};
	return made;
}

/** An instant `ms` from now, as a one-time schedule says it. */
export function soon(ms: number): { readonly kind: "once"; readonly at: string } {
	return { kind: "once", at: new Date(Date.now() + ms).toISOString() };
}
