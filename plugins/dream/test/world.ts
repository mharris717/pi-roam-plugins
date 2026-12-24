// A real Pi with this plugin, a project "Webshop" and a notes folder, for the end-to-end tests: real sessions on real
// workers, their model a script.
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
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
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type DreamConfig, type DreamResult, type NotesId, NotesKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

type Script = Parameters<typeof testModelProvider>[1]["script"];

export class World {
	t: TestServer;
	readonly owner: PagePerson;
	readonly pi: WorkspaceId;
	readonly project: WorkspaceId;
	readonly device: MachineId;
	/** The notes folder. */
	readonly folder: string;

	private constructor(fields: Pick<World, "t" | "owner" | "pi" | "project" | "device" | "folder">) {
		this.t = fields.t;
		this.owner = fields.owner;
		this.pi = fields.pi;
		this.project = fields.project;
		this.device = fields.device;
		this.folder = fields.folder;
	}

	static async open(): Promise<World> {
		const t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		const owner = await machineOwner(t, context);
		const folder = await realpath(await mkdtemp(join(tmpdir(), "dream-notes-")));
		const fields = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const one = await ctx.get(OneThing, { kind: ThisDevice.name });
			const device = (await until(one.thing, (thing) => thing !== "", within("This device", ctx))) as MachineId;
			const by = { kind: "person", person: owner.person } as const;
			const { workspace: project } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Webshop", input: { folder }, by },
				ctx,
			);
			return { pi, project, device };
		}, context);
		return new World({ t, owner, folder, ...fields });
	}

	async close(): Promise<void> {
		await this.t.close(context);
		await rm(this.folder, { recursive: true, force: true });
	}

	/** Stops the server and starts it again on the same data. */
	async restart(): Promise<void> {
		this.t = await this.t.restart(context);
	}

	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.t.host.root(fn, context);
	}

	async as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return (await this.t.client(who, context)).root(fn, context);
	}

	async write(path: string, text: string): Promise<void> {
		await mkdir(dirname(join(this.folder, path)), { recursive: true });
		await writeFile(join(this.folder, path), text);
	}

	read(path: string): Promise<string> {
		return readFile(join(this.folder, path), "utf8");
	}

	/** A model whose answers are `script`, in order. */
	async model(script: Script): Promise<ModelChoice> {
		const provider = await testModelProvider(this.t, { workspace: this.project, by: this.owner, script }, context);
		return { provider, model: ids.model("faux-1"), thinking: "off" };
	}

	/** Notes over the folder, made by the owner. */
	notes(input: Partial<Omit<DreamConfig, "location">> = {}): Promise<NotesId> {
		return this.asServer(async (ctx) => {
			const { thing } = await makeThing(
				await ctx.get(Things, {}),
				NotesKind,
				{
					workspace: this.project,
					name: "Notes",
					input: { location: { machine: this.device, folder: this.folder }, ...input },
					by: { kind: "person", person: this.owner.person },
				},
				ctx,
			);
			return thing;
		});
	}

	/** The notes as `who` holds them. */
	holding<T>(who: PagePerson, notes: NotesId, fn: (ref: Held, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.as(who, async (ctx) =>
			fn(await ctx.get(NotesKind.contract, { workspace: this.project, thing: notes }), ctx),
		);
	}

	/** A session in the project in which the owner said `said` and the model answered with `script`. */
	async session(
		name: string,
		said: string,
		script: Script,
		input: { readonly shared?: boolean } = {},
	): Promise<SessionId> {
		const session = await this.emptySession(name, script, input);
		await this.say(session, said);
		return session;
	}

	async emptySession(
		name: string,
		script: Script,
		input: { readonly shared?: boolean } = {},
		chosen?: ModelChoice,
	): Promise<SessionId> {
		const model = chosen ?? (await this.model(script));
		return this.asServer(async (ctx) => {
			const { workspace } = await makeWorkspace(
				await ctx.get(Things, {}),
				SessionWorkspace,
				{
					workspace: this.project,
					name,
					input: { model, ...input },
					by: { kind: "person", person: this.owner.person },
				},
				ctx,
			);
			return sessionOf(workspace);
		});
	}

	/** Says `text` in `session` as the owner and waits until the agent is done. */
	async say(session: SessionId, text: string): Promise<EntryRecord[]> {
		const saidAt = Date.now();
		const entries = await this.#say(session, text);
		// The session's row, which a Dream finds it by, follows its transcript a moment later.
		await this.asServer(async (ctx) => {
			const { activity } = await ctx.get(Workspace, { workspace: session });
			await until(activity!, (row) => (row?.touchedAt ?? 0) >= saidAt, within("the session's row", ctx));
		});
		return entries;
	}

	#say(session: SessionId, text: string): Promise<EntryRecord[]> {
		return this.as(this.owner, async (ctx) => {
			const feed = await this.#main(session, ctx);
			await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const view = (await until(
				withTicks(feed, "read")!.view,
				(now) => settledAfter(now as ConversationView | null, text),
				within(`the answer to ${text}`, ctx),
			)) as ConversationView;
			return [...view.entries];
		});
	}

	async #main(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		return ctx.get(AgentConversation, { session, conversation: main });
	}

	/** Waits until the agent of `session` gave `count` answers. */
	async answered(session: SessionId, count: number): Promise<void> {
		await this.as(this.owner, async (ctx) => {
			const feed = withTicks(await this.#main(session, ctx), "read")!;
			const answers = (view: ConversationView | null) =>
				view?.entries.filter(({ kind }) => kind === "pi.assistant").length ?? 0;
			await until(feed.view, (now) => answers(now as ConversationView | null) >= count, within("an answer", ctx));
		});
	}

	/** Every entry of a session, as the owner. */
	entries(session: SessionId): Promise<EntryRecord[]> {
		return this.as(this.owner, async (ctx) => {
			const feed = withTicks(await this.#main(session, ctx), "read")!;
			return (await feed.entries({ limit: 100, order: "ascending" }, ctx)).items as EntryRecord[];
		});
	}

	/** Waits for the notes' Dream to end that started after `after`; how it ended. */
	ended(notes: NotesId, after = 0): Promise<DreamResult> {
		return this.holding(this.owner, notes, async (ref, ctx) => {
			const status = await until(
				ref.status!,
				({ running, last }) => running === null && last !== null && last.startedAt > after,
				within("the Dream's end", ctx),
			);
			return status.last!;
		});
	}

	/** Dreams by hand; how it ended. */
	async dream(notes: NotesId): Promise<DreamResult> {
		const after = Date.now() - 1;
		await this.holding(this.owner, notes, async (ref, ctx) => {
			await ref.dream!({}, ctx);
		});
		return this.ended(notes, after);
	}
}

type Held = Reference<typeof NotesKind.contract>;

/** Whether a final answer follows the input `text`. */
function settledAfter(view: ConversationView | null, text: string): boolean {
	const entries = view?.entries ?? [];
	const at = entries.findLastIndex((entry) =>
		JSON.stringify(entry.model ?? null).includes(JSON.stringify(text).slice(1, -1)),
	);
	return (
		at !== -1 &&
		entries.slice(at + 1).some((entry) => {
			const message = entry.model?.[0];
			return entry.kind === "pi.assistant" && message?.role === "assistant" && message.stopReason !== "toolUse";
		})
	);
}
