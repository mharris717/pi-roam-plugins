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
import { type VaultId, VaultKind, type VaultSource } from "../contract.ts";
import { checkedSource } from "../source.ts";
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
const made = (name: string, source: VaultSource = { kind: "http", url: keepass.url }): Promise<VaultId> =>
	as(me, async (ctx) => {
		const here = await ctx.get(Workspace, { workspace: h.workspace });
		await until(here.state, () => here.makeThing !== undefined, within("Make", ctx));
		return (await here.makeThing!({ kind: VaultKind.name, name, input: { source } }, ctx)).thing as VaultId;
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
		await vault.connect!({ password: PASSWORD }, ctx);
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
			await assert.rejects(vault.connect!({ password: "wrong" }, ctx), {
				code: "rcarmo.keepass.wrong-password",
			});
			await until(vault.connection!, ({ connected }) => !connected, within("no connection", ctx));
			const found = await vault.connect!({ password: PASSWORD }, ctx);
			assert.deepEqual([found.name, found.entries], ["Lab", 2]);
			await until(vault.connection!, ({ connected }) => connected, within("the connection", ctx));
			assert.equal((await vault.search!({ query: "git" }, ctx)).entries[0]!.uuid, ENTRY);
		});
	});

	it("keeps a working connection when replacing it fails, and forgets it on disconnect", async () => {
		const thing = await connected("Replacing");
		await holding(me, thing, async (vault, ctx) => {
			await until(vault.state, () => vault.connect !== undefined, within("Connect", ctx));
			await assert.rejects(vault.connect!({ password: "wrong" }, ctx), {
				code: "rcarmo.keepass.wrong-password",
			});
			assert.equal((await vault.overview!(ctx)).name, "Lab");
			await vault.disconnect!(ctx);
			await assert.rejects(vault.overview!(ctx), { code: "rcarmo.keepass.not-connected" });
		});
	});

	it("never writes the password in clear, nor gives it to a holder", async () => {
		const thing = await connected("At rest");
		await holding(me, thing, async (vault, ctx) => {
			await until(vault.connection!, ({ connected }) => connected, within("the connection", ctx));
			assert.deepEqual(vault.connection!.value, { source: { kind: "http", url: keepass.url }, connected: true });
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

describe("making", () => {
	it("refuses an address that would send the password in clear, and a path that isn't one", async () => {
		await assert.rejects(made("Clear", { kind: "http", url: "http://vault.example/" }), {
			code: "rcarmo.keepass.needs-https",
		});
		await assert.rejects(made("Path", { kind: "process", command: "keepass-mcp", vault: "vault.kdbx" }), {
			code: "rcarmo.keepass.bad-path",
		});
	});

	it("lets only who may run programs on this device make a vault that runs one", async () => {
		const source = { kind: "process", command: "keepass-mcp", vault: "/vault.kdbx" } as const;
		const ann = await person(t, { name: "Ann maker", in: [h.workspace], role: "participant" }, context);
		const caller = { kind: "person", person: ann.person } as const;
		await assert.rejects(
			as(me, (ctx) => checkedSource(source, h.workspace, caller, ctx)),
			/may not use here/,
		);
		const thing = await made("Program", source);
		await holding(me, thing, async (vault, ctx) => {
			await until(vault.connection!, ({ source }) => source !== null, within("the source", ctx));
			assert.deepEqual(vault.connection!.value, { source, connected: false });
		});
	});
});

describe("who gets what", () => {
	it("gives a Viewer lookups, a Participant secrets, an Editor writes and an Admin the connection", async () => {
		const thing = await connected("Roles");
		const viewer = ["entry", "guide", "health", "help", "inspectKey", "overview", "search"] as const;
		const participant = [...viewer, "audit", "code", "secret"] as const;
		const editor = [...participant, "create", "createKey", "rotate"] as const;
		const expected = { viewer, participant, editor, admin: [...editor, "connect", "disconnect"] } as const;
		for (const role of ["viewer", "participant", "editor", "admin"] as const) {
			const ann = await person(t, { name: `Ann ${role}`, in: [h.workspace], role }, context);
			await holding(ann, thing, async (vault, ctx) => {
				await until(vault.state, () => vault.search !== undefined, within("Look up", ctx));
				assert.deepEqual(
					expected.admin.filter((member) => vault[member] !== undefined),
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

	it("creates an entry and reads a secret, but never the one it generated", async () => {
		const vault = await connected("Create");
		const text = await script(
			`const vault = ${JSON.stringify(vault)};
			const made = await tools.rcarmo__keepass__vault__create({
				vault, path: "tokens/ci/prod/deploy", kind: "service_token", generator: { kind: "token" },
			});
			const read = await tools.rcarmo__keepass__vault__reveal({ vault, target: "${ENTRY}", field: "Password" });
			return { made, read };`,
		);
		assert.match(text, /tokens\/ci\/prod\/deploy/);
		assert.match(text, /pw-SECRET/);
		assert.doesNotMatch(text, /new-SECRET/);
	});

	it("gets no TOTP seed, which a person may read", async () => {
		const vault = await connected("Seed");
		const text = await script(
			`return await tools.rcarmo__keepass__vault__reveal({ vault: ${JSON.stringify(vault)}, target: "${ENTRY}", field: " otp" });`,
		);
		assert.match(text, /TOTP seed/);
		assert.doesNotMatch(text, /seed-SECRET/);
		await holding(me, vault, async (held, ctx) => {
			await until(held.state, () => held.secret !== undefined, within("Use", ctx));
			assert.match((await held.secret!({ target: ENTRY, field: "otp" }, ctx)).value, /seed-SECRET/);
		});
	});

	it("reveals nothing once a person makes it a Viewer of the vault", async () => {
		const vault = await connected("Lowered");
		await as(me, async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: h.workspace });
			const party = { kind: "agent", session: sessionOf(h.workspace) } as const;
			await here.setRole!({ party, role: "viewer", thing: vault }, ctx);
		});
		const text = await script(
			`return await tools.rcarmo__keepass__vault__reveal({ vault: ${JSON.stringify(vault)}, target: "${ENTRY}", field: "Password" });`,
		);
		assert.doesNotMatch(text, /pw-SECRET/);
	});
});

describe("a restart", () => {
	it("keeps the vault connected", async () => {
		const thing = await connected("Restart");
		await h.close(context);
		t = await t.restart(context);
		const answered = await holding(me, thing, async (vault, ctx) => {
			await until(vault.state, () => vault.overview !== undefined, within("Connect", ctx));
			return vault.overview!(ctx);
		});
		assert.equal(answered.name, "Lab");
	});
});
