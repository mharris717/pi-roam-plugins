// The keepass-mcp client alone: which addresses and passwords it takes, what of an answer it passes on, and its words
// for each way a call fails.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { PluginError } from "@earendil-works/pi-roam/v1";
import { checkPassword, checkUrl, code, entry, inspectKey, overview, search, secret } from "../client.ts";
import { SEARCH_LIMIT } from "../contract.ts";
import { ENTRY, KEY, SECRETS, type StandIn, standInKeepassMcp } from "./stand-in-keepass-mcp.ts";

const PASSWORD = "pässwörd-鍵 ✓";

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
		assert.equal((await overview({ url: real.url, password: PASSWORD })).name, "Lab");
		const other = await started({ password: PASSWORD });
		const redirecting = await started({ password: PASSWORD, redirect: other.url });
		await assert.rejects(overview({ url: redirecting.url, password: PASSWORD }), refusedAs("unreachable"));
		assert.deepEqual(other.tokens, []);
	});
});

describe("the answers", () => {
	it("name an entry's notes and fields without a value of theirs", async () => {
		const { url } = await started({ password: PASSWORD });
		const detail = await entry({ url, password: PASSWORD }, ENTRY);
		assert.deepEqual(detail.fields, ["otp", "API token"]);
		assert.equal(detail.entry.hasNotes, true);
		assert.equal(detail.entry.username, "octocat");
		const all = JSON.stringify([detail, await search({ url, password: PASSWORD }, { query: "" })]);
		for (const secret of SECRETS) assert.ok(!all.includes(secret), secret);
	});

	it("say when a search matched more than it shows", async () => {
		const { url } = await started({ password: PASSWORD, bulk: SEARCH_LIMIT });
		const access = { url, password: PASSWORD };
		const found = await search(access, { query: "git" });
		assert.deepEqual([found.entries.length, found.more], [SEARCH_LIMIT, true]);
		assert.deepEqual((await search(access, { query: "bastion" })).more, false);
	});

	it("carry the live code, a key's public facts and one revealed field", async () => {
		const { url } = await started({ password: PASSWORD });
		const access = { url, password: PASSWORD };
		assert.deepEqual(await code(access, ENTRY), {
			code: "123456",
			period: 30,
			remainingSeconds: 12,
			issuer: "GitHub",
			account: "octocat",
		});
		const key = await inspectKey(access, KEY);
		assert.deepEqual([key.fingerprint, key.hasPrivateKey, key.certificate], ["SHA256:abc", true, null]);
		assert.deepEqual(await secret(access, ENTRY, "Password"), { field: "Password", value: "pw-SECRET" });
	});
});

describe("a failed call", () => {
	it("says what went wrong", async () => {
		const server = await started({ password: PASSWORD });
		const access = { url: server.url, password: PASSWORD };
		await assert.rejects(overview({ ...access, password: "wrong" }), refusedAs("wrong-password"));
		await assert.rejects(entry(access, "nowhere"), refusedAs("refused"));
		await assert.rejects(code(access, KEY), refusedAs("refused"));
		await server.close();
		await assert.rejects(overview(access), refusedAs("unreachable"));
	});
});
