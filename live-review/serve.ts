// Review rig: Pi Roam's real server with the KeePass plugin and a scripted model, driven over a small control port.
import { writeFileSync } from "node:fs";
import http from "node:http";
import { BACKGROUND_CONTEXT as context, idOf, Request, RequestInbox, SIGN_IN_STORAGE, sessionOf, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner as machineOwner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { VaultKind } from "/home/user/pi-roam-plugins/plugins/keepass/contract.ts";

const PLUGIN = process.env.PLUGIN ?? "/home/user/pi-roam-plugins/plugins/keepass";
const t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER], idleMs: 900_000 }, context);
const owner = await machineOwner(t, context);
const root = <T>(f: (ctx: any) => Promise<T>) => t.host.root(f, context);
const pi = await root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
const people: Record<string, any> = { owner };
const issue = (who: any) => root(async (ctx) => (await ctx.get(SignIns, {})).issue({ person: who.person, name: who.name ?? "Owner", provider: "test", subject: who.person, label: "live", kind: "browser" } as any, ctx));
const tokens: Record<string, unknown> = { owner: await issue(owner) };
const by = () => ({ kind: "person", person: owner.person }) as const;
const as = async <T>(who: any, f: (ctx: any) => Promise<T>) => (await t.client(who, context)).root(f, context);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mainOf(session: any, ctx: any) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list: any) => list.rows.length > 0, ctx)).rows;
	const agent: any = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key: any) => key !== null, ctx))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

const v1 = await import("@earendil-works/pi-roam/v1");
const v1server = await import("@earendil-works/pi-roam/v1/server");
const ops: Record<string, (a: any) => Promise<unknown>> = {
	eval: async ({ code }) => new Function("h", `return (async () => { ${code} })()`)({ t, root, as, people, pi, context, v1, v1server, VaultKind, sleep, until, owner }),
	say: async ({ session, text, as: who }) =>
		as(people[who ?? "owner"], async (ctx) => {
			const feed: any = withTicks(await mainOf(session, ctx), "send");
			await feed.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
			return { ok: true };
		}),
	transcript: async ({ session, as: who }) =>
		as(people[who ?? "owner"], async (ctx) => {
			const read: any = withTicks(await mainOf(session, ctx), "read");
			await sleep(300);
			const view = read.view.value;
			return { entries: (view?.entries ?? []).map((e: any) => ({ kind: e.kind, text: JSON.stringify(e).slice(0, 200000) })) };
		}),
	requests: async ({ as: who }) =>
		as(people[who ?? "owner"], async (ctx) => {
			const inbox: any = await ctx.get(RequestInbox, {});
			return { rows: (await inbox.actionablePage({ limit: 20 }, ctx)).rows };
		}),
	answer: async ({ request, allow, as: who }) =>
		as(people[who ?? "owner"], async (ctx) => {
			const held: any = await ctx.get(Request, { request });
			for (let n = 0; n < 30 && held.answer === undefined; n++) await sleep(100);
			if (held.answer === undefined) return { notGranted: true };
			try { return { value: await held.answer({ answer: { allow } }, ctx) }; } catch (error: any) { return { error: String(error?.message ?? error) }; }
		}),
	info: async () => ({ origin: `http://127.0.0.1:${t.port}`, storage: SIGN_IN_STORAGE, pi, tokens, dataDir: t.dataDir, home: t.home }),
	errors: async () => ({ errors: t.errors.map((e: any) => [e.kind, e.message, String(e.error?.stack ?? e.stack ?? JSON.stringify(e)).slice(0, 1500)]), pageErrors: t.pageErrors }),
	person: async ({ name, in: where, role }) => {
		const who = await person(t, { name, in: where ?? [pi], role }, context);
		people[name] = who; tokens[name] = await issue({ ...who, name });
		return { person: who.person, token: tokens[name] };
	},
	vault: async ({ workspace, name, source, password, as: who }) => {
		const thing = await root(async (ctx) => (await makeThing(await ctx.get(Things, {}), VaultKind, { workspace: workspace ?? pi, name, input: { source }, by: who ? { kind: "person", person: people[who].person } : by() } as any, ctx)).thing);
		if (password !== undefined) await ops.call!({ workspace: workspace ?? pi, thing, method: "connect", args: { password } });
		return { thing };
	},
	call: async ({ as: who, workspace, thing, method, args }) =>
		as(people[who ?? "owner"], async (ctx) => {
			const held: any = await ctx.get(VaultKind.contract, { workspace: workspace ?? pi, thing });
			for (let n = 0; n < 40 && held[method] === undefined; n++) await sleep(100);
			if (held[method] === undefined) return { notGranted: true, state: String(held.state?.value?.kind ?? held.state?.value) };
			for (let left = 20; ; left--) {
				try {
					return { value: args === undefined ? await held[method](ctx) : await held[method](args, ctx) };
				} catch (error: any) {
					if (left > 0 && String(error).includes("Secret vault failed")) { await sleep(150); continue; }
					return { error: { code: error?.code, text: String(error?.message ?? error) } };
				}
			}
		}),
	read: async ({ as: who, workspace, thing }) =>
		as(people[who ?? "owner"], async (ctx) => {
			const held: any = await ctx.get(VaultKind.contract, { workspace: workspace ?? pi, thing });
			await sleep(800);
			return { connection: held.connection?.value, members: Object.keys(held).filter((k) => held[k] !== undefined) };
		}),
	session: async ({ name, workspace, script }) => {
		const provider = await testModelProvider(t, { workspace: pi, by: owner, script: script.map((s: any) => (typeof s === "string" ? s : callAnswer("codemode", { code: s.code }))) }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const made = await root(async (ctx) => makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, { workspace: workspace ?? pi, name, input: { model }, by: by() } as any, ctx));
		return { workspace: made.workspace, session: sessionOf(made.workspace) };
	},
	role: async ({ workspace, thing, party, role }) =>
		as(owner, async (ctx) => {
			const here: any = await ctx.get(Workspace, { workspace: workspace ?? pi });
			await until(here.state, () => here.setRole !== undefined, ctx);
			await here.setRole({ party: party.person ? { kind: "person", person: people[party.person].person } : party, role, ...(thing ? { thing } : {}) }, ctx);
			return { ok: true };
		}),
};

http.createServer(async (request, response) => {
	let body = "";
	for await (const chunk of request) body += String(chunk);
	try {
		const { op, ...args } = JSON.parse(body || "{}");
		response.end(JSON.stringify(await ops[op]!(args), null, 1));
	} catch (error: any) {
		response.statusCode = 500;
		response.end(JSON.stringify({ failed: String(error?.stack ?? error) }));
	}
}).listen(7799, "127.0.0.1");
writeFileSync("/home/user/live/info.json", JSON.stringify(await ops.info!({}), null, 1));
console.log("up", t.port);
