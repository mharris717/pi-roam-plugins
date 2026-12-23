import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import {
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { DEFAULT_POLICY, type DrillRequest, type RepositoryId, RepositoryKind } from "../contract.ts";
import { literalPattern, patternLine, runDrill } from "../drill.ts";
import { parseCredentials, parseLocation } from "../location.ts";
import { type Access, checkRetention, checkVersion, diff, list, repositoryId, snapshots } from "../restic.ts";
import { ResticService } from "../service.ts";
import { ResticStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-restic.mjs", import.meta.url));
const PASSWORD = "correct horse";
const ORIGINAL_PATH = process.env.PATH ?? "";
const ORIGINAL_LANG = process.env.LANG;

const installed = /^restic 0\.(1[7-9]|[2-9]\d)/.test(
	spawnSync("restic", ["version"], { encoding: "utf8" }).stdout ?? "",
);
const REAL = installed ? {} : { skip: "needs restic 0.17 or newer on PATH" };

let dir: string;
const cleanups: (() => Promise<unknown>)[] = [];

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "restic-test-"));
});
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
	process.env.PATH = ORIGINAL_PATH;
	if (ORIGINAL_LANG === undefined) delete process.env.LANG;
	else process.env.LANG = ORIGINAL_LANG;
	await rm(dir, { recursive: true, force: true });
});

/** Puts the stand-in first on PATH. */
function useFake(): void {
	const bin = join(dir, "bin");
	mkdirSync(bin, { recursive: true });
	copyFileSync(FAKE, join(bin, "restic"));
	// Its shebang's `node` is the one running the tests, also where PATH has another.
	writeFileSync(
		join(bin, "restic"),
		readFileSync(FAKE, "utf8").replace("#!/usr/bin/env node", `#!${process.execPath}`),
	);
	// A file named `restic` has no extension: its folder says it is a module.
	writeFileSync(join(bin, "package.json"), '{ "type": "module" }');
	chmodSync(join(bin, "restic"), 0o755);
	process.env.PATH = `${bin}${delimiter}${ORIGINAL_PATH}`;
}

const accessTo = (location: string, extra: Partial<Access> = {}): Access => ({
	location,
	password: PASSWORD,
	credentials: [],
	...extra,
});
const optionsFor = (location: string, extra: Partial<Access> = {}) => ({
	access: accessTo(location, extra),
	cacheDir: join(dir, "cache"),
});

const sample = (files: number, extra: Partial<DrillRequest> = {}): DrillRequest => ({
	snapshot: "latest",
	scope: { kind: "sample", files },
	maxMiB: 100,
	...extra,
});

describe("locations and credentials", () => {
	it("takes Restic's own forms", () => {
		for (const location of [
			"/srv/backups",
			"rest:https://nas.local:8000/me/",
			"s3:s3.amazonaws.com/bucket/prefix",
			"sftp:me@nas:/srv/restic",
			"sftp://me@nas:2222//srv/restic",
			"b2:bucket:path",
			"rclone:nas:backups/pi",
		])
			assert.equal(parseLocation(` ${location} `), location);
	});

	it("refuses what could start a program, or show a password", () => {
		for (const location of [
			"relative/folder",
			"file:/srv",
			"rest:",
			"rest:https://me:secret@nas/",
			"s3:https://key:secret@host/bucket",
			"sftp:-oProxyCommand=touch /tmp/x:/srv",
			"sftp:me@-oProxyCommand=x:/srv",
			"sftp://me:secret@nas/srv",
			"rclone::sftp,ssh=touch:/srv",
			"rclone:nas,ssh=touch:/srv",
			"/srv/back\nups",
		])
			assert.throws(() => parseLocation(location), location);
	});

	it("takes storage credentials only", () => {
		const good = [{ name: "AWS_ACCESS_KEY_ID", value: "id" }];
		assert.deepEqual(parseCredentials(good), good);
		for (const name of ["RESTIC_PASSWORD_COMMAND", "PATH", "LD_PRELOAD", "RCLONE_CONFIG", ""])
			assert.throws(() => parseCredentials([{ name, value: "x" }]), name);
	});
});

describe("running restic", () => {
	beforeEach(useFake);

	it("reads snapshots, folders and changes", async () => {
		const options = optionsFor("/repo");
		assert.equal(await repositoryId(options), "c".repeat(64));
		const { snapshots: found, total } = await snapshots(options);
		assert.equal(total, 2);
		assert.deepEqual(
			found.map(({ shortId, files, tags }) => [shortId, files, tags]),
			[
				["bbbbbbbb", 2, ["nightly"]],
				["aaaaaaaa", null, []],
			],
		);
		const listing = await list("latest", "/home/../home/", options);
		assert.equal(listing.snapshot, "b".repeat(64));
		assert.deepEqual(
			listing.entries.map(({ name, size }) => [name, size]),
			[
				["a.txt", 5],
				["docs", null],
			],
		);
		await assert.rejects(list("latest", "/nope", options), /not in the snapshot/);
		await assert.rejects(list("latest", "home", options), /absolute/);
		const changes = await diff("aaaaaaaa", "bbbbbbbb", options);
		assert.deepEqual([changes.added, changes.removed, changes.changed, changes.total], [1, 1, 1, 3]);
		assert.deepEqual([changes.addedBytes, changes.removedBytes], [11, 3]);
	});

	it("reports what a policy would remove and which groups are stale", async () => {
		const at = (iso: string) => checkRetention(DEFAULT_POLICY, optionsFor("/repo"), Date.parse(iso));
		const recent = (await at("2026-12-22T00:00:00Z")).groups[0];
		assert.deepEqual([recent?.keep, recent?.remove, recent?.stale], [1, 1, false]);
		assert.equal((await at("2026-12-25T00:00:00Z")).groups[0]?.stale, true);
		const off = await checkRetention({ ...DEFAULT_POLICY, maxAgeHours: 0 }, optionsFor("/repo"), Date.now() + 1e12);
		assert.equal(off.groups[0]?.stale, false);
		const none = { ...DEFAULT_POLICY, daily: 0, weekly: 0, monthly: 0 };
		await assert.rejects(checkRetention(none, optionsFor("/repo")), /no keep rule/);
	});

	it("says why a repository didn't open, without its secrets", async () => {
		const reason = async (location: string, extra: Partial<Access> = {}) => {
			const error = await snapshots(optionsFor(location, extra)).then(
				() => assert.fail("opened"),
				(failure: { message: string; reason: { key: string } }) => failure,
			);
			return [error.reason.key, error.message] as const;
		};
		assert.equal((await reason("/repo", { password: "wrong" }))[0], "wrongPassword");
		assert.equal((await reason("/nowhere"))[0], "noRepository");
		assert.equal((await reason("/locked"))[0], "locked");
		const [key, message] = await reason("/leaky", {
			credentials: [{ name: "AWS_SECRET_ACCESS_KEY", value: "s3cr3t-value" }],
		});
		assert.equal(key, "resticFailed");
		assert.equal(message, "Fatal: denied for *** ***");
	});

	it("refuses an old Restic", async () => {
		process.env.LANG = "old";
		await assert.rejects(checkVersion(optionsFor("/repo")), /older than 0\.17/);
	});

	it("stops the process on a cancel and on a timeout", async () => {
		const abort = new AbortController();
		const cancelled = snapshots({ ...optionsFor("/slow"), signal: abort.signal });
		setTimeout(() => abort.abort(), 300);
		await assert.rejects(cancelled, /cancelled/);
		await assert.rejects(snapshots({ ...optionsFor("/slow"), timeoutMs: 300 }), /timedOut/);
	});
});

describe("restore drills", () => {
	const drill = (location: string, request: DrillRequest, signal?: AbortSignal) =>
		runDrill(request, join(dir, "drills"), 20, { ...optionsFor(location), signal }, () => {});

	it("escapes names into patterns that match only themselves", () => {
		assert.equal(literalPattern("/a/we[i]rd *?\\"), "/a/we\\[i\\]rd \\*\\?\\\\");
		assert.equal(patternLine("/a/$HOME"), "/a/$$HOME");
	});

	it("passes with a fingerprint that depends on content alone, and leaves nothing behind", async () => {
		useFake();
		const whole = await drill("/repo", sample(10));
		assert.deepEqual([whole.outcome, whole.verified, whole.expected, whole.bytes], ["passed", 2, 2, 11]);
		assert.match(whole.fingerprint, /^[0-9a-f]{64}$/);
		const path = await drill("/repo", sample(1, { scope: { kind: "path", path: "/" } }));
		assert.equal(path.fingerprint, whole.fingerprint);
		assert.deepEqual(readdirSync(join(dir, "drills")), []);
	});

	it("fails when a file is missing, though Restic reported success", async () => {
		useFake();
		const result = await drill("/lossy", sample(10));
		assert.deepEqual([result.outcome, result.verified, result.expected], ["failed", 1, 2]);
		assert.match(result.problem, /\/home\/a\.txt: missing/);
		assert.equal(result.fingerprint, "");
	});

	it("skips what is over its limit", async () => {
		useFake();
		const root = join(dir, "drills");
		const tiny = { ...sample(1, { scope: { kind: "path", path: "/" } }), maxMiB: 0.000001 };
		const result = await runDrill(tiny, root, 20, optionsFor("/repo"), () => {});
		assert.equal(result.outcome, "skipped");
		assert.equal(existsSync(root), false);
	});

	it("runs one per repository, and a cancel ends it", async () => {
		useFake();
		const service = new ResticService({ dataDir: join(dir, "data"), cacheDir: join(dir, "cache") });
		cleanups.push(() => service.close());
		const id = "repository-1" as RepositoryId;
		const outcomes: string[] = [];
		const start = () =>
			service.startDrill(id, accessTo("/slow"), sample(1), async ({ outcome }) => void outcomes.push(outcome));
		assert.equal(start(), true);
		assert.equal(start(), false);
		assert.equal(service.stageOf(id), "listing");
		await service.cancelDrill(id);
		assert.deepEqual(outcomes, ["cancelled"]);
		assert.equal(service.stageOf(id), null);
	});
});

/** A real repository with two snapshots of a folder of awkward names; its location. */
async function realRepository(): Promise<string> {
	const source = join(dir, "source");
	const location = join(dir, "repo");
	mkdirSync(join(source, "docs", "locked"), { recursive: true });
	writeFileSync(join(source, "docs", "a.txt"), "hello");
	writeFileSync(join(source, "docs", "we[i]rd *$HOME.txt"), "odd");
	writeFileSync(join(source, "docs", "locked", "in.txt"), "inside");
	chmodSync(join(source, "docs", "locked"), 0o500);
	writeFileSync(join(source, "blob.bin"), randomBytes(2_000_000));
	await symlink("/etc/passwd", join(source, "link"));
	const restic = (...args: string[]) =>
		execFileSync("restic", args, {
			cwd: source,
			env: { ...process.env, RESTIC_REPOSITORY: location, RESTIC_PASSWORD: PASSWORD },
			stdio: "pipe",
		});
	restic("init");
	restic("backup", "--host", "nas", ".");
	writeFileSync(join(source, "docs", "a.txt"), "hello again");
	writeFileSync(join(source, "new.txt"), "new");
	restic("backup", "--host", "nas", "--tag", "nightly", ".");
	cleanups.push(async () => chmodSync(join(source, "docs", "locked"), 0o700));
	return location;
}

describe("a real repository", REAL, () => {
	it("is browsed, compared, checked and drilled without a change to it", async () => {
		const location = await realRepository();
		const options = optionsFor(location);
		const before = execFileSync("find", [location, "-type", "f"], { encoding: "utf8" }).split("\n").sort();
		const { snapshots: found } = await snapshots(options);
		const [newest, oldest] = found;
		assert.ok(newest !== undefined && oldest !== undefined);
		assert.deepEqual(newest.tags, ["nightly"]);
		const docs = await list("latest", "/docs", options);
		assert.deepEqual(docs.entries.map(({ name }) => name).sort(), ["a.txt", "locked", "we[i]rd *$HOME.txt"]);
		await assert.rejects(list("latest", "/none", options), /not in the snapshot/);
		const changes = await diff(oldest.id, newest.id, options);
		assert.deepEqual([changes.added, changes.removed, changes.changed], [1, 0, 1]);
		const report = await checkRetention({ ...DEFAULT_POLICY, daily: 1, weekly: 0, monthly: 0 }, options);
		assert.deepEqual([report.groups[0]?.keep, report.groups[0]?.remove, report.groups[0]?.stale], [1, 1, false]);

		const minor = await checkVersion(options);
		const root = join(dir, "drills");
		const all = await runDrill(sample(100), root, minor, options, () => {});
		assert.deepEqual([all.outcome, all.verified, all.expected, all.problem], ["passed", 5, 5, ""]);
		const folder = await runDrill(
			sample(1, { scope: { kind: "path", path: "/docs" } }),
			root,
			minor,
			options,
			() => {},
		);
		assert.deepEqual([folder.outcome, folder.verified], ["passed", 3]);
		assert.deepEqual(readdirSync(root), []);
		const after = execFileSync("find", [location, "-type", "f"], { encoding: "utf8" }).split("\n").sort();
		assert.deepEqual(after, before);
	});

	it("fails a drill of damaged data", async () => {
		const location = await realRepository();
		const packs = execFileSync("find", [join(location, "data"), "-type", "f", "-size", "+500k"], {
			encoding: "utf8",
		});
		const pack = packs.trim().split("\n")[0] ?? "";
		chmodSync(pack, 0o600);
		const bytes = readFileSync(pack);
		bytes.fill(0, 1_000, 1_100);
		writeFileSync(pack, bytes);
		const result = await runDrill(sample(100), join(dir, "drills"), 20, optionsFor(location), () => {});
		assert.equal(result.outcome, "failed");
		// The damaged file is on disk in its full size.
		assert.deepEqual([result.verified, result.expected], [4, 5]);
		assert.match(result.problem, /blob\.bin/);
	});
});

describe("the repository kind", () => {
	let t: TestServer;
	let h: TestHarness;
	let owner: PagePerson;
	let repository: RepositoryId;

	/** Holds the repository as `principal` where the agent works. */
	const holding = <T>(
		principal: PiRoamPrincipal,
		use: (ref: Reference<typeof RepositoryKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	) =>
		t.host.root(
			async (ctx) => use(await ctx.get(RepositoryKind.contract, { workspace: h.workspace, thing: repository }), ctx),
			context,
			{ principal },
		);
	const connect = (location = "/repo", password = PASSWORD) =>
		holding(owner, async (ref, ctx) => {
			await until(ref.connection!, () => ref.connect !== undefined, within("Edit", ctx));
			await ref.connect!({ location, password, credentials: [] }, ctx);
		});
	/** Runs `code` as the agent's script; what it returned, as the model reads it. */
	const script = async (code: string) => {
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		await h.ask("Look at the backups.", context);
		return h.results().at(-1)?.text ?? "";
	};

	beforeEach(async () => {
		useFake();
		t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		cleanups.push(() => t.close(context));
		h = await testHarness(t, { plugins: [ROOT] }, context);
		cleanups.push(() => h.close(context));
		owner = await machineOwner(t, context);
		repository = await t.host.root(
			async (ctx) => {
				const here = await ctx.get(Workspace, { workspace: h.workspace });
				await until(here.state, () => here.makeThing !== undefined, within("Make", ctx));
				const made = await here.makeThing!({ kind: RepositoryKind.name, name: "NAS", input: {} }, ctx);
				return made.thing as RepositoryId;
			},
			context,
			{ principal: owner },
		);
	});

	it("saves only a connection that opened, and never shows its password", async () => {
		await refused(connect("/repo", "wrong pw"), "invalid", "wrongPassword");
		await holding(owner, async (ref, ctx) => {
			assert.equal(ref.connection!.value, null);
			await refused(ref.snapshots!({}, ctx), "invalid", "notConnected");
		});
		await connect();
		await holding(owner, async (ref, ctx) => {
			await until(ref.connection!, (value) => value !== null, within("the connection", ctx));
			assert.deepEqual(ref.connection!.value, { location: "/repo", repositoryId: "c".repeat(64) });
			assert.equal((await ref.snapshots!({}, ctx)).total, 2);
			await ref.disconnect!({}, ctx);
			await until(ref.connection!, (value) => value === null, within("the disconnect", ctx));
		});
	});

	it("lets only an owner connect, and an Editor set the policy", async () => {
		const ann = await person(t, { name: "Ann", in: [h.workspace] }, context);
		await holding(ann, async (ref, ctx) => {
			const args = { location: "/repo", password: PASSWORD, credentials: [] };
			await refused(ref.connect!(args, ctx), "forbidden", "ownerOnly");
			await refused(ref.disconnect!({}, ctx), "forbidden", "ownerOnly");
			await ref.setPolicy!({ ...DEFAULT_POLICY, last: 3 }, ctx);
			await until(ref.policy!, ({ last }) => last === 3, within("the policy", ctx));
		});
	});

	it("gives agents the backups and drills, not the connection", async () => {
		await connect();
		const tools = "tools.rcarmo__restic__repository__";
		const target = `repository: ${JSON.stringify(repository)}`;
		const read = await script(
			`const { total } = await ${tools}snapshots({ ${target} });` +
				`const { entries } = await ${tools}list({ ${target}, snapshot: "latest", path: "/home" });` +
				`const { added } = await ${tools}diff({ ${target}, from: "aaaaaaaa", to: "bbbbbbbb" });` +
				`const { report } = await ${tools}retention({ ${target} });` +
				`return { total, names: entries.map((e) => e.name), added, remove: report.groups[0].remove };`,
		);
		assert.match(read, /"total":\s*2/);
		assert.match(read, /"remove":\s*1/);
		await script(`return await ${tools}drill({ ${target}, snapshot: "latest" });`);
		await holding(owner, async (ref, ctx) => {
			await until(ref.drills!, ([last]) => last?.outcome === "passed", within("the drill", ctx));
			await until(ref.stage!, (stage) => stage === null, within("the end", ctx));
			assert.deepEqual([ref.drills!.value.length, ref.drills!.value[0]?.verified, ref.stage!.value], [1, 2, null]);
		});
		assert.match(await script(`return await ${tools}drills({ ${target} });`), /passed/);
		assert.match(await script(`return typeof ${tools}connect;`), /undefined|not a function|no tool/i);
	});

	it("shows only the drills of the repository connected now", async () => {
		await connect();
		await holding(owner, async (ref, ctx) => {
			await ref.startDrill!(sample(1), ctx);
			await until(ref.drills!, ([last]) => last?.outcome === "passed", within("the drill", ctx));
			await until(ref.stage!, (stage) => stage === null, within("the end", ctx));
			await ref.connect!({ location: "/other", password: PASSWORD, credentials: [] }, ctx);
			await until(ref.drills!, (drills) => drills.length === 0, within("the other repository", ctx));
			await ref.connect!({ location: "/repo", password: PASSWORD, credentials: [] }, ctx);
			await until(ref.drills!, ([last]) => last?.outcome === "passed", within("the first one again", ctx));
		});
	});

	it("cancels a drill, and one cut off by a stop reads as interrupted", async () => {
		await connect("/slow");
		await holding(owner, async (ref, ctx) => {
			await ref.startDrill!(sample(1), ctx);
			await refused(ref.startDrill!(sample(1), ctx), "invalid", "drillRunning");
			await ref.cancelDrill!({}, ctx);
			await until(ref.drills!, ([last]) => last?.outcome === "cancelled", within("the cancel", ctx));
			await until(ref.stage!, (stage) => stage === null, within("the end", ctx));
			await t.host.root(async (root) => {
				const left = { ...ref.drills!.value[0]!, id: "left", outcome: "running" as const, finishedAt: null };
				await (await root.get(ResticStore, {})).putDrill({ repository, drill: left }, root);
			}, context);
			await until(ref.drills!, ([last]) => last?.outcome === "interrupted", within("the leftover", ctx));
		});
	});
});
