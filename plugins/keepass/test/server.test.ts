// The vault kind on a real test server with Pi's own Secrets: who gets what, connecting and disconnecting, the master
// password at rest and across a restart, and a session's agent using the tools. One server serves the file: each case
// makes a vault of its own.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	sessionOf,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type VaultId, VaultKind } from "../contract.ts";
import { ENTRY, KEY, type StandIn, standInKeepassMcp } from "./stand-in-keepass-mcp.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PASSWORD = "correct horse battery";

type Vault = Reference<typeof VaultKind.contract>;

let t: TestServer;
let h: TestHarness;
let keepass: StandIn;
let me: PiRoamPrincipal;
before(async () => {
	keepass = await standInKeepassMcp({ password: PASSWORD });
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
	me = await owner(t, context);
});
after(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await keepass?.close();
	}
});

const as = <T>(principal: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	t.host.root(fn, context, { principal });

/** Makes a vault in the session's workspace. */
const made = (name: string): Promise<VaultId> =>
	as(me, async (ctx) => {
		const here = await ctx.get(Workspace, { workspace: h.workspace });
		await until(here.state, () => here.makeThing !== undefined, within("Make", ctx));
		return (await here.makeThing!({ kind: VaultKind.name, name, input: {} }, ctx)).thing as VaultId;
	});

const holding = <T>(
	principal: PiRoamPrincipal,
	thing: VaultId,
	fn: (vault: Vault, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	workspace: WorkspaceId = h.workspace,
) => as(principal, async (ctx) => fn(await ctx.get(VaultKind.contract, { workspace, thing }), ctx));

const connected = async (name: string): Promise<VaultId> => {
	const thing = await made(name);
	await holding(me, thing, async (vault, ctx) => {
		await until(vault.state, () => vault.connect !== undefined, within("Connect", ctx));
		await vault.connect!({ url: keepass.url, password: PASSWORD }, ctx);
	});
	return thing;
};

/** Runs `code` as the session's agent; its result's text. */
async function script(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	await h.ask("Use the vault.", context);
	return h.results().at(-1)!.text;
}

describe("connecting", () => {
	it("saves nothing when the vault doesn't open, and serves once it does", async () => {
		const thing = await made("Connecting");
		await holding(me, thing, async (vault, ctx) => {
			await until(vault.state, () => vault.connect !== undefined, within("Connect", ctx));
			await assert.rejects(vault.search!({ query: "" }, ctx), { code: "rcarmo.keepass.not-connected" });
			await assert.rejects(vault.connect!({ url: keepass.url, password: "wrong" }, ctx), {
				code: "rcarmo.keepass.wrong-password",
			});
			await assert.rejects(vault.connect!({ url: "http://vault.example/", password: "x" }, ctx), {
				code: "rcarmo.keepass.needs-https",
			});
			await until(vault.connection!, ({ connected, url }) => !connected && url === "", within("no connection", ctx));
			const found = await vault.connect!({ url: keepass.url, password: PASSWORD }, ctx);
			assert.deepEqual([found.name, found.entries], ["Lab", 2]);
			await until(vault.connection!, ({ connected }) => connected, within("the connection", ctx));
			assert.equal((await vault.search!({ query: "git" }, ctx)).entries[0]!.uuid, ENTRY);
		});
	});

	it("keeps a working connection when replacing it fails, and forgets it on disconnect", async () => {
		const thing = await connected("Replacing");
		await holding(me, thing, async (vault, ctx) => {
			await until(vault.state, () => vault.connect !== undefined, within("Connect", ctx));
			await assert.rejects(vault.connect!({ url: keepass.url, password: "wrong" }, ctx), {
				code: "rcarmo.keepass.wrong-password",
			});
			assert.equal((await vault.check!(ctx)).name, "Lab");
			await vault.disconnect!(ctx);
			await assert.rejects(vault.check!(ctx), { code: "rcarmo.keepass.not-connected" });
		});
	});

	it("never writes the password in clear, nor gives it to a holder", async () => {
		const thing = await connected("At rest");
		await holding(me, thing, async (vault, ctx) => {
			await until(vault.connection!, ({ connected }) => connected, within("the connection", ctx));
			assert.deepEqual(vault.connection!.value, { url: keepass.url, connected: true });
		});
		let read = 0;
		for (const file of await readdir(t.dataDir, { recursive: true, withFileTypes: true })) {
			if (!file.isFile()) continue;
			const bytes = await readFile(join(file.parentPath, file.name)).catch(() => undefined);
			if (bytes === undefined) continue;
			read++;
			assert.ok(!bytes.includes(PASSWORD), file.name);
		}
		assert.ok(read > 0);
	});
});

describe("who gets what", () => {
	it("gives a Viewer lookups, a Participant codes, and an Editor secrets and the connection", async () => {
		const thing = await connected("Roles");
		const expected = {
			viewer: ["entry", "inspectKey", "search"],
			participant: ["code", "entry", "inspectKey", "search"],
			editor: ["check", "code", "connect", "disconnect", "entry", "inspectKey", "search", "secret"],
		} as const;
		for (const role of ["viewer", "participant", "editor"] as const) {
			const ann = await person(t, { name: `Ann ${role}`, in: [h.workspace], role }, context);
			await holding(ann, thing, async (vault, ctx) => {
				await until(vault.state, () => vault.search !== undefined, within("Look up", ctx));
				const members = [
					"check",
					"code",
					"connect",
					"disconnect",
					"entry",
					"inspectKey",
					"search",
					"secret",
				] as const;
				assert.deepEqual(
					members.filter((member) => vault[member] !== undefined),
					expected[role],
				);
			});
		}
	});
});

describe("a session's agent", () => {
	it("finds an entry, gets its code and inspects a key", async () => {
		const vault = await connected("Agent");
		const text = await script(
			`const vault = ${JSON.stringify(vault)};
			const { entries } = await tools.rcarmo__keepass__vault__search({ vault, query: "git" });
			const target = entries[0].uuid;
			const detail = await tools.rcarmo__keepass__vault__entry({ vault, target });
			const { code } = await tools.rcarmo__keepass__vault__code({ vault, target });
			const key = await tools.rcarmo__keepass__vault__inspect_key({ vault, target: ${JSON.stringify(KEY)} });
			return { fields: detail.fields, code, fingerprint: key.fingerprint };`,
		);
		assert.match(text, /123456/);
		assert.match(text, /SHA256:abc/);
		assert.doesNotMatch(text, /SECRET/);
	});

	it("reveals a secret only once a person makes it Admin of the vault", async () => {
		const vault = await connected("Reveal");
		const reveal = `return await tools.rcarmo__keepass__vault__reveal({ vault: ${JSON.stringify(vault)}, target: "${ENTRY}", field: "Password" });`;
		assert.doesNotMatch(await script(reveal), /pw-SECRET/);
		await as(me, async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: h.workspace });
			const party = { kind: "agent", session: sessionOf(h.workspace) } as const;
			await here.setRole!({ party, role: "admin", thing: vault }, ctx);
		});
		assert.match(await script(reveal), /pw-SECRET/);
	});
});

describe("a restart", () => {
	it("keeps the vault connected", async () => {
		const thing = await connected("Restart");
		await h.close(context);
		t = await t.restart(context);
		const answered = await holding(me, thing, async (vault, ctx) => {
			await until(vault.state, () => vault.check !== undefined, within("Connect", ctx));
			return vault.check!(ctx);
		});
		assert.equal(answered.name, "Lab");
	});
});
