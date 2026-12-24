// A real session's agent and a vault above its session: it gets no secret of it without a role a person gave it, and its
// `rotate` waits for a person: a no refuses it, so does a yes of someone who couldn't do it themselves, and a yes given
// after a server restart still lets it through.

import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	type ThingId,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { VaultKind } from "../contract.ts";
import { ENTRY, type StandIn, standInKeepassMcp } from "./stand-in-keepass-mcp.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PASSWORD = "correct horse battery";

let t: TestServer;
let keepass: StandIn;
let owner: PagePerson;
let vault: ThingId;
before(async () => {
	keepass = await standInKeepassMcp({ password: PASSWORD });
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	const pi = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const workspace = await things.pi({}, ctx);
		const source = { kind: "http", url: keepass.url } as const;
		const made = await makeThing(things, VaultKind, { workspace, name: "Lab", input: { source }, by: by() }, ctx);
		vault = made.thing;
		return workspace;
	});
	await as(owner, async (ctx) => {
		const held = await ctx.get(VaultKind.contract, { workspace: pi, thing: vault });
		await until(held.state, () => held.connect !== undefined, within("Connect", ctx));
		// A server just started may still be making its secret vault, which refuses a save meanwhile.
		for (let left = 20; ; left--) {
			try {
				return void (await held.connect!({ password: PASSWORD }, ctx));
			} catch (error) {
				if (left === 0 || !String(error).includes("Secret vault failed")) throw error;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
		}
	});
});
after(async () => {
	try {
		await t?.close(context);
	} finally {
		await keepass?.close();
	}
});

it("gives an agent no secret of a vault above its session", async () => {
	const session = await running(`const out = {};
		for (const [name, args] of [["entry", {}], ["reveal", { field: "Password" }], ["code", {}], ["audit"]]) {
			const call = args === undefined ? { vault } : { vault, target: "${ENTRY}", ...args };
			out[name] = await tools["rcarmo__keepass__vault__" + name](call).then(() => "answered", () => "refused");
		}
		return out;`);
	const text = (await settled(session)).replaceAll("\\", "");
	for (const name of ["reveal", "code", "audit"]) assert.match(text, new RegExp(`"${name}": ?"refused"`));
	assert.match(text, /"entry": ?"answered"/);
});

it("replaces nothing on the yes of someone who may not replace it themselves", async () => {
	const session = await running(ROTATE, "editor");
	const ann = await person(t, { name: "Ann", in: [session], role: "editor" }, context);
	const request = await asked();
	await answer(request, true, ann);
	assert.match(await settled(session), /approved replacing/);
	assert.equal(rotated(), 0);
});

it("replaces nothing when a person says no", async () => {
	const session = await running(ROTATE, "editor");
	const request = await asked();
	assert.equal(rotated(), 0, "parked until answered");
	await answer(request, false);
	assert.match(await settled(session), /approved replacing/);
	assert.equal(rotated(), 0);
});

it("replaces the secret once a person says yes, also after a restart", async () => {
	const session = await running(ROTATE, "editor");
	const request = await asked();
	t = await t.restart(context);
	await answer(request, true);
	const text = await settled(session);
	assert.match(text, /logins\/github\.com/);
	assert.doesNotMatch(text, /SECRET/);
	assert.equal(rotated(), 1);
});

const rotated = () => keepass.calls.filter(({ tool }) => tool === "keepass_rotate_secret").length;

const ROTATE = `return await tools.rcarmo__keepass__vault__rotate({
	vault, target: "${ENTRY}", generator: { kind: "passphrase" },
});`;

/** A session whose agent, with `role` on the vault if any, was sent an input and runs `code` for it. */
async function running(code: string, role?: "editor"): Promise<SessionId> {
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const script = [callAnswer("codemode", { code: `const vault = ${JSON.stringify(vault)};\n${code}` }), "Done."];
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const session = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: pi, name: "Errands", input: { model }, by: by() },
			ctx,
		);
		return sessionOf(made.workspace);
	});
	await as(owner, async (ctx) => {
		if (role !== undefined) {
			const here = await ctx.get(Workspace, { workspace: pi });
			await until(here.state, () => here.setRole !== undefined, within("Share", ctx));
			await here.setRole!({ party: { kind: "agent", session }, role, thing: vault }, ctx);
		}
		const feed = withTicks(await mainOf(session, ctx), "send")!;
		await feed.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	return session;
}

/** Waits for the agent to finish; its last tool result's text. */
function settled(session: SessionId): Promise<string> {
	return as(owner, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const finished = (view: ConversationView | null) => JSON.stringify(view?.entries ?? []).includes("Done.");
		const view = await until(read.view, (now) => finished(now as ConversationView | null), within("the answer", ctx));
		const results = (view as ConversationView).entries.filter((entry) => entry.kind === "pi.tool-result");
		return JSON.stringify(results.at(-1));
	});
}

/** The session's main conversation, as the caller holds it. */
async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** Waits for the request in the owner's Inbox, which names the entry by its path. */
function asked() {
	return as(owner, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) {
					assert.match(JSON.stringify(row), /Replace the password of logins\/github\.com in Lab/);
					return row.request;
				}
				await until(inbox.revision, (now) => now !== revision, within("the request", ctx));
			}
		} finally {
			await watching.stop();
		}
	});
}

function answer(request: Awaited<ReturnType<typeof asked>>, allow: boolean, who: PagePerson = owner) {
	return as(who, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow } }, ctx));
}

const by = () => ({ kind: "person", person: owner.person }) as const;

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
