// The keepass-mcp client alone, over HTTP and as a program: which addresses and passwords it takes, what of an answer it
// passes on, what it asks a write for, and its words for each way a call fails.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PluginError } from "@earendil-works/pi-roam/v1";
import {
	audit,
	checkPassword,
	code,
	create,
	createKey,
	entry,
	guide,
	health,
	help,
	inspectKey,
	overview,
	rotate,
	search,
	secret,
} from "../client.ts";
import { FOLDERS, SEARCH_LIMIT } from "../contract.ts";
import { checkUrl } from "../source.ts";
import { ENTRY, KEY, SECRETS, type StandIn, standInKeepassMcp } from "./stand-in-keepass-mcp.ts";

const PASSWORD = "pässwörd-鍵 ✓";

const at = (url: string) => ({ kind: "http", url }) as const;

const open: StandIn[] = [];
async function started(options: Parameters<typeof standInKeepassMcp>[0]): Promise<StandIn> {
	const server = await standInKeepassMcp(options);
	open.push(server);
	return server;
}
afterEach(async () => {
	for (const server of open.splice(0)) await server.close();
});

/** Matches a refusal of this plugin's by its code. */
const refusedAs = (code: string) => (error: unknown) => {
	assert.ok(error instanceof PluginError, String(error));
	assert.equal(error.code, `rcarmo.keepass.${code}`);
	return true;
};

describe("the address", () => {
	it("takes https anywhere and http on this machine only", () => {
		for (const url of [
			"https://vault.example/mcp",
			"http://127.0.0.1:8080/mcp",
			"http://[::1]:1/",
			"http://localhost/",
		])
			assert.equal(checkUrl(` ${url} `), url);
		for (const url of ["http://vault.example/mcp", "http://127.0.0.1.example/", "http://192.168.1.2/"])
			assert.throws(() => checkUrl(url), refusedAs("needs-https"));
		for (const url of ["", "vault", "file:///a.kdbx", "https://user:pw@vault.example/", "https://vault.example/#x"])
			assert.throws(() => checkUrl(url), refusedAs("bad-url"));
	});
});

describe("the password", () => {
	it("refuses what a header can't carry unchanged", () => {
		checkPassword(PASSWORD);
		for (const password of ["", " a", "a ", "a\r\nX-Other: 1", "a\u0000"])
			assert.throws(() => checkPassword(password), refusedAs("bad-password"));
	});

	it("reaches the server whole outside ASCII, and never follows a redirect", async () => {
		const real = await started({ password: PASSWORD });
		assert.equal((await overview({ source: at(real.url), password: PASSWORD })).name, "Lab");
		const other = await started({ password: PASSWORD });
		const redirecting = await started({ password: PASSWORD, redirect: other.url });
		await assert.rejects(overview({ source: at(redirecting.url), password: PASSWORD }), refusedAs("unreachable"));
		assert.deepEqual(other.tokens, []);
	});
});

describe("the answers", () => {
	it("name an entry's notes and fields without a value of theirs", async () => {
		const { url } = await started({ password: PASSWORD });
		const detail = await entry({ source: at(url), password: PASSWORD }, ENTRY, { all: false });
		assert.deepEqual(detail.fields, ["API token"]);
		assert.equal(detail.rotatable, true);
		assert.equal(detail.entry.hasNotes, true);
		assert.equal(detail.entry.username, "octocat");
		const all = JSON.stringify([detail, await search({ source: at(url), password: PASSWORD }, { query: "" })]);
		for (const secret of SECRETS) assert.ok(!all.includes(secret), secret);
	});

	it("say when a search matched more than it shows", async () => {
		const { url } = await started({ password: PASSWORD, bulk: SEARCH_LIMIT });
		const access = { source: at(url), password: PASSWORD };
		const found = await search(access, { query: "git" });
		assert.deepEqual([found.entries.length, found.more], [SEARCH_LIMIT, true]);
		assert.deepEqual((await search(access, { query: "bastion" })).more, false);
	});

	it("carry the live code, a key's public facts and one revealed field", async () => {
		const { url } = await started({ password: PASSWORD });
		const access = { source: at(url), password: PASSWORD };
		assert.deepEqual(await code(access, ENTRY), {
			code: "123456",
			period: 30,
			remainingSeconds: 12,
			issuer: "GitHub",
			account: "octocat",
		});
		const key = await inspectKey(access, KEY);
		assert.deepEqual([key.fingerprint, key.hasPrivateKey, key.certificate], ["SHA256:abc", true, null]);
		assert.deepEqual(await secret(access, ENTRY, "Password", { all: false }), {
			field: "Password",
			value: "pw-SECRET",
		});
	});
});

describe("a seed or a private key", () => {
	it("is answered only when asked for all, however its field is asked for or named", async () => {
		const { url } = await started({ password: PASSWORD });
		const access = { source: at(url), password: PASSWORD };
		for (const field of ["otp", " OTP ", "private_key", "Private_Key", "odd"]) {
			await assert.rejects(secret(access, ENTRY, field, { all: false }), refusedAs("withheld"), field);
		}
		assert.match((await secret(access, ENTRY, "otp", { all: true })).value, /seed-SECRET/);
		assert.deepEqual((await entry(access, ENTRY, { all: true })).fields, ["otp", "API token"]);
	});
});

describe("a write", () => {
	it("asks for generated secrets only, and answers none", async () => {
		const server = await started({ password: PASSWORD });
		const access = { source: at(server.url), password: PASSWORD };
		const made = await create(access, {
			path: "logins/example.com/me",
			kind: "login",
			generator: { kind: "password", length: 32 },
		});
		assert.deepEqual(made, {
			uuid: "new",
			path: "logins/example.com/me",
			warnings: ["Set expiresAt or rotationDays."],
		});
		const turned = await rotate(access, { target: ENTRY, generator: { kind: "token" } });
		const key = await createKey(access, { path: "keys/ssh/new/me" });
		assert.ok(!JSON.stringify([made, turned, key]).includes("new-SECRET"));
		const [creating, , rotating, rehearsing, storing] = server.calls.map(({ args }) => args);
		assert.deepEqual([creating?.mode, creating?.generate_password], ["create_only", true]);
		assert.deepEqual([rotating?.field, rotating?.generate], ["Password", true]);
		assert.deepEqual([rehearsing?.mode, storing?.mode, storing?.generate], ["dry_run", undefined, true]);
	});

	it("never replaces the password of a key's entry, which may lock the key", async () => {
		const server = await started({ password: PASSWORD });
		const access = { source: at(server.url), password: PASSWORD };
		const generator = { kind: "token" } as const;
		await assert.rejects(rotate(access, { target: KEY, generator }), refusedAs("not-rotatable"));
		assert.ok(server.calls.every(({ tool }) => tool !== "keepass_rotate_secret"));
	});

	it("refuses a path that isn't folders and a title", async () => {
		const access = { source: at("http://127.0.0.1:1/"), password: PASSWORD };
		for (const path of ["title", "logins//x", "logins/../x", "/logins/x"]) {
			await assert.rejects(createKey(access, { path }), refusedAs("bad-entry-path"));
		}
	});

	it("never replaces an entry that is there", async () => {
		const server = await started({ password: PASSWORD });
		const access = { source: at(server.url), password: PASSWORD };
		await assert.rejects(createKey(access, { path: "keys/bastion" }), refusedAs("exists"));
		assert.equal(server.calls.length, 1);
		const taken = { path: "logins/github.com", kind: "login", generator: { kind: "password" } } as const;
		await assert.rejects(create(access, taken), refusedAs("exists"));
	});
});

describe("the state", () => {
	it("lists the conventional folders first, with the vault's own after them", async () => {
		const { url } = await started({ password: PASSWORD });
		const { folders } = await overview({ source: at(url), password: PASSWORD });
		assert.deepEqual(
			folders.map(({ name }) => name),
			[...FOLDERS, "archive"],
		);
		assert.deepEqual(folders[0], { name: "logins", entries: 1 });
	});

	it("checks the server's health without the password", async () => {
		const server = await started({ password: PASSWORD });
		assert.equal(await health(at(server.url)), "answering");
		assert.deepEqual(server.health, { asked: 1, withPassword: false });
		await server.close();
		assert.equal(await health(at(server.url)), "down");
		const deep = await started({ password: PASSWORD });
		assert.equal(await health(at(deep.url.replace("/mcp", "/api/mcp"))), "answering");
	});

	it("says which entries need attention, the worst first, and not how long a password is", async () => {
		const { url } = await started({ password: PASSWORD });
		assert.deepEqual(await audit({ source: at(url), password: PASSWORD }), {
			checked: 2,
			entries: [
				{ uuid: ENTRY, path: "logins/github.com", issues: ["reused", "weak"] },
				{ uuid: KEY, path: "keys/bastion", issues: ["expired"] },
			],
			more: false,
		});
	});

	it("plans with the tools that are here, leaving out the steps that aren't", async () => {
		const { url } = await started({ password: PASSWORD });
		assert.equal(
			await help({ source: at(url), password: PASSWORD }, "store a token"),
			"Store it.\n1. search: Checks whether it exists.\n2. create: Creates it; set expiresAt.\n3. entry\n- Keep titles short.\n- Set rotationDays.",
		);
	});

	it("reads a guide", async () => {
		const { url } = await started({ password: PASSWORD });
		assert.match(await guide({ source: at(url), password: PASSWORD }, "namespacing"), /guidelines\/namespacing/);
	});
});

describe("a program on this machine", () => {
	let dir: string;
	let command: string;
	let vault: string;
	before(async () => {
		dir = await mkdtemp(join(tmpdir(), "keepass-"));
		command = join(dir, "keepass-mcp");
		vault = join(dir, "vault.kdbx");
		const standIn = fileURLToPath(new URL("./stand-in-process.ts", import.meta.url));
		await writeFile(command, `#!/bin/sh\nexec "${process.execPath}" "${standIn}" "$@"\n`, { mode: 0o755 });
	});
	after(() => rm(dir, { recursive: true, force: true }));

	it("gets the file and key as arguments and the password in its environment, with nothing else of Pi's", async () => {
		process.env.KEEPASS_TEST_LEAK = "leak";
		const source = { kind: "process", command, vault, keyFile: join(dir, "a.key") } as const;
		assert.equal((await overview({ source, password: PASSWORD })).name, "Lab");
		const { args, env } = JSON.parse(await readFile(vault, "utf8")) as { args: string[]; env: NodeJS.ProcessEnv };
		assert.deepEqual(args, ["--transport", "stdio", "--kdbx", vault, "--key-file", join(dir, "a.key")]);
		assert.equal(env.KEEPASS_PASSWORD, PASSWORD);
		assert.equal(env.KEEPASS_TEST_LEAK, undefined);
		assert.equal(await health(source), "local");
	});

	it("says when the password is wrong or the program isn't there", async () => {
		const source = { kind: "process", command, vault } as const;
		await assert.rejects(overview({ source, password: "wrong" }), refusedAs("wrong-password"));
		const missing = { ...source, command: join(dir, "nowhere") };
		await assert.rejects(overview({ source: missing, password: PASSWORD }), refusedAs("cant-start"));
	});
});

describe("a failed call", () => {
	it("says what went wrong", async () => {
		const server = await started({ password: PASSWORD });
		const access = { source: at(server.url), password: PASSWORD };
		await assert.rejects(overview({ ...access, password: "wrong" }), refusedAs("wrong-password"));
		await assert.rejects(entry(access, "nowhere", { all: true }), refusedAs("refused"));
		await assert.rejects(code(access, KEY), refusedAs("refused"));
		await server.close();
		await assert.rejects(overview(access), refusedAs("unreachable"));
	});
});
