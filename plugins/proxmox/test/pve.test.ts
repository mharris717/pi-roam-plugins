// The API client by itself: what an address, a token and a fingerprint may be, and that nothing, above all not the
// token, reaches a server whose certificate isn't the trusted one.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { readOverview } from "../cluster.ts";
import { isSecret, isTokenId, PveClient, PveError, parseAddress, parseFingerprint, readCertificate } from "../pve.ts";
import { type FakePve, fakePve, SECRET, TOKEN_ID } from "./fake-pve.ts";

describe("what a person types", () => {
	it("reads an address, with Proxmox's port unless another is named", () => {
		const cases: readonly (readonly [string, string | undefined])[] = [
			["pve.lan", "https://pve.lan:8006"],
			[" 10.0.0.2:8007 ", "https://10.0.0.2:8007"],
			["https://pve.lan:8006/#v1:0:18", "https://pve.lan:8006"],
			["https://pve.lan:443/", "https://pve.lan:443"],
			["[fd00::1]", "https://[fd00::1]:8006"],
			["http://pve.lan", undefined],
			["https://user:pw@pve.lan", undefined],
			["ftp://pve.lan", undefined],
			["", undefined],
		];
		for (const [typed, url] of cases) assert.equal(parseAddress(typed), url, typed);
	});

	it("takes only a whole token ID and a secret that can't end a header", () => {
		assert.ok(isTokenId("root@pam!full") && isTokenId("first.last@ldap-eu!pi_roam"));
		for (const bad of ["root", "root@pam", "root@pam!", "root@pam!a=b", "a b@pam!c"]) assert.ok(!isTokenId(bad), bad);
		assert.ok(isSecret(SECRET));
		for (const bad of ["", "short", `${SECRET}\r\nX: y`, `${TOKEN_ID}=${SECRET}`]) assert.ok(!isSecret(bad), bad);
	});

	it("reads a fingerprint with or without colons", () => {
		const pairs = Array.from({ length: 32 }, () => "AB");
		assert.equal(parseFingerprint(pairs.join("").toLowerCase()), pairs.join(":"));
		assert.equal(parseFingerprint("AB:CD"), undefined);
	});
});

describe("the connection", () => {
	let pve: FakePve;
	before(async () => {
		pve = await fakePve();
	});
	after(() => pve.close());

	const client = (fingerprint: string, secret = SECRET) =>
		new PveClient({ url: pve.url, tokenId: TOKEN_ID, fingerprint, secret }, undefined);
	const problem = (kind: string) => (error: unknown) => error instanceof PveError && error.problem === kind;

	it("shows the certificate without a request", async () => {
		const { certificate, trusted } = await readCertificate(pve.url, undefined);
		assert.deepEqual([certificate.fingerprint, certificate.subject, trusted], [pve.fingerprint, "pve", false]);
		assert.deepEqual(pve.requests, []);
	});

	it("sends nothing to a server with another certificate, or one nobody vouches for", async () => {
		await assert.rejects(client(pve.fingerprint.replace(/^../, "00")).get("/version"), problem("changed"));
		await assert.rejects(client("").get("/version"), problem("untrusted"));
		assert.deepEqual(pve.requests, []);
	});

	it("reads with the trusted certificate, and tells a refused token from a missing permission", async () => {
		assert.deepEqual(await client(pve.fingerprint).get("/version"), { version: "9.3.1" });
		await assert.rejects(client(pve.fingerprint, "wrong-secret").get("/version"), problem("unauthorized"));
		pve.forbid.add("/cluster/status");
		await assert.rejects(client(pve.fingerprint).get("/cluster/status"), problem("forbidden"));
	});

	it("reads an answer Proxmox zipped unasked", async () => {
		assert.deepEqual(await client(pve.fingerprint).get("/nodes/pve/journal"), ["s=0a;i=1", "a line", "s=0a;i=2"]);
	});

	it("tells an unreachable server, and never names the secret", async () => {
		const gone = new PveClient(
			{ url: "https://127.0.0.1:1", tokenId: TOKEN_ID, fingerprint: "", secret: SECRET },
			undefined,
		);
		await assert.rejects(
			gone.get("/version"),
			(error: unknown) => problem("unreachable")(error) && !String((error as Error).stack).includes(SECRET),
		);
	});
});

describe("a guest that hangs", () => {
	let pve: FakePve;
	before(async () => {
		pve = await fakePve();
	});
	after(() => pve.close());
	const client = () =>
		new PveClient({ url: pve.url, tokenId: TOKEN_ID, fingerprint: pve.fingerprint, secret: SECRET }, undefined);

	it("keeps its listed row and number, and hides nothing of the others", async () => {
		pve.guests.set(103, {
			type: "qemu",
			name: "new",
			unnamed: true,
			status: "running",
			listed: "stopped",
			snapshots: [],
		});
		pve.hang.add("/nodes/pve/lxc/201/").add("/nodes/pve/qemu/103/").add("/cluster/status");
		const silent: number[] = [];
		const { guests } = await readOverview(client(), new Set([101, 103, 201]), (vmid) => silent.push(vmid));
		assert.deepEqual(silent.sort(), [103, 201]);
		assert.deepEqual(
			guests.map(({ vmid, name, status }) => [vmid, name, status]),
			[
				[101, "web", "running"],
				[102, "db", "stopped"],
				[103, "103", "stopped"],
				[201, "dns", "running"],
				[900, "base", "stopped"],
			],
		);
	});

	it("still fails when the server itself is away", async () => {
		await pve.close();
		await assert.rejects(
			readOverview(client(), new Set([201])),
			(error) => error instanceof PveError && error.problem === "unreachable",
		);
	});
});
