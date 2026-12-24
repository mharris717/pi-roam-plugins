// What the real-server tests share: a webhook receiver, places, sessions with a scripted model, and channels.
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type PagePerson, type TestServer, testModelProvider, within } from "@earendil-works/pi-roam/v1/testing";
import { type PushId, type PushInput, PushKind } from "../contract.ts";

type Root = Ctx<PiRoamPrincipal>;

/** What a webhook got. */
export type Hook = {
	readonly path: string;
	readonly headers: IncomingHttpHeaders;
	readonly body: Readonly<Record<string, string>>;
};

/** A local webhook: `hooks` in the order they came; `answer` the status it answers with. */
export async function webhookReceiver() {
	const hooks: Hook[] = [];
	const state = { answer: 200 };
	const server = createServer((request, response) => {
		const chunks: Buffer[] = [];
		request.on("data", (chunk: Buffer) => chunks.push(chunk));
		request.on("end", () => {
			const body = JSON.parse(Buffer.concat(chunks).toString()) as Hook["body"];
			hooks.push({ path: request.url ?? "", headers: request.headers, body });
			response.writeHead(state.answer).end();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		hooks,
		state,
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		close: () => new Promise<unknown>((resolve) => server.close(resolve)),
	};
}

/** Waits until `holds`, at most `ms`. */
export async function eventually(holds: () => boolean, what: string, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;
	while (!holds()) {
		if (Date.now() > end) throw new Error(`never happened: ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

/** Lets `ms` pass, for what must not happen. */
export const quietFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs `fn` over a link signed in as `person`. */
export async function as<T>(server: TestServer, person: PagePerson, fn: (ctx: Root) => Promise<T>): Promise<T> {
	const link = await server.client(person, context);
	return link.root(fn, context);
}

/** Waits until this Pi can keep a secret: its key vault is made as the server starts. */
export function vaultReady(server: TestServer): Promise<unknown> {
	return server.host.root(async (ctx) => {
		const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
		return until(vault.thing, (thing) => thing !== "", within("the key vault", ctx));
	}, context);
}

export function rootOf(server: TestServer): Promise<WorkspaceId> {
	return server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
}

/** A channel in `workspace` made by `by`. */
export function channelIn(
	server: TestServer,
	workspace: WorkspaceId,
	by: PagePerson,
	input: PushInput,
	name = "Channel",
): Promise<PushId> {
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const source = { kind: "person", person: by.person } as const;
		return (await makeThing(things, PushKind, { workspace, name, input, by: source }, ctx)).thing;
	}, context);
}

/** A session in `workspace` whose model answers with `script` in turn. */
export async function sessionWith(
	server: TestServer,
	workspace: WorkspaceId,
	by: PagePerson,
	name: string,
	script: readonly string[],
	{ shared = true, modelGone = false }: { readonly shared?: boolean; readonly modelGone?: boolean } = {},
): Promise<SessionId> {
	const provider = await testModelProvider(server, { workspace, by, script, name: `Faux ${name}` }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const source = { kind: "person", person: by.person } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace, name, input: { model, shared }, by: source },
			ctx,
		);
		// Its runs fail: the model it chose is no longer there.
		if (modelGone) await things.remove({ thing: provider }, ctx);
		return sessionOf(made.workspace);
	}, context);
}

/** Sends `text` to `session` as `person`; doesn't wait for the run. */
export function say(server: TestServer, person: PagePerson, session: SessionId, text = "Go."): Promise<unknown> {
	return as(server, person, async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the agent's row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const conversation = await ctx.get(AgentConversation, { session, conversation: main });
		const submission = { parts: [text], whenBusy: "steer" as const, requestId: uuidv7() };
		await withTicks(conversation, "send")!.submit(submission, ctx);
	});
}

/** Declines the one open request `person` may answer, as they would from the Inbox. */
export function declineFromInbox(server: TestServer, person: PagePerson): Promise<unknown> {
	return as(server, person, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const [row] = (await inbox.page({ closed: false, limit: 10 }, ctx)).rows;
		await withTicks(await ctx.get(Request, { request: row!.request }), "respond")!.decline({}, ctx);
	});
}

/** The tick object `tick` of `channel` in `workspace`, for `fn`, as `person`. */
export function editing<T>(
	server: TestServer,
	person: PagePerson,
	workspace: WorkspaceId,
	channel: PushId,
	fn: (edit: NonNullable<ReturnType<typeof editOf>>, ctx: Root) => Promise<T>,
): Promise<T> {
	return as(server, person, async (ctx) => {
		const held = await ctx.get(PushKind.contract, { workspace, thing: channel });
		return fn(editOf(held)!, ctx);
	});
}

type HeldPush = Awaited<ReturnType<typeof holdPush>>;
const holdPush = (ctx: Root, workspace: WorkspaceId, thing: PushId) => ctx.get(PushKind.contract, { workspace, thing });
const editOf = (held: HeldPush) => withTicks(held, "edit");
