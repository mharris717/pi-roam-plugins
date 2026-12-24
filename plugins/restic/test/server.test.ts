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
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, Machines } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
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
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import {
	DEFAULT_POLICY,
	DEFAULT_SCHEDULES,
	type DrillRequest,
	EMPTY_PLAN,
	type Plan,
	type RepositoryId,
	RepositoryKind,
	type Run,
	type Schedule,
} from "../contract.ts";
import { hashLine, patternLine, runDrill } from "../drill.ts";
import { parseCredentials, parseLocation } from "../location.ts";
import {
	type Access,
	checkRetention,
	checkVersion,
	diff,
	initialise,
	lineSplitter,
	list,
	literalPattern,
	type ResticError,
	type RunOptions,
	repositoryId,
	snapshots,
	stats,
} from "../restic.ts";
import { runBackup, runCheck, runForget, runRestore } from "../runs.ts";
import { dueAt, nextRun } from "../schedule.ts";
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
	process.env.RESTIC_CACHE_DIR = join(dir, "cache");
});
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
	process.env.PATH = ORIGINAL_PATH;
	delete process.env.FAKE_RESTIC_LOG;
	delete process.env.RESTIC_CACHE_DIR;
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
const env = new NodeExecutionEnv({ cwd: "/" });
const optionsFor = (location: string, extra: Partial<Access> = {}): RunOptions => ({
	env,
	access: accessTo(location, extra),
	context,
});
const noProgress = () => {};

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
		// Restic refuses a policy that would empty a group; the report still says so.
		const emptying = await checkRetention({ ...none, tags: ["none"] }, optionsFor("/repo"));
		assert.deepEqual([emptying.groups[0]?.keep, emptying.groups[0]?.remove], [0, 2]);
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
		const cancelled = snapshots({ ...optionsFor("/slow"), context: withAbortSignal(abort.signal, context) });
		setTimeout(() => abort.abort(), 300);
		await assert.rejects(cancelled, /cancelled/);
		await assert.rejects(snapshots({ ...optionsFor("/slow"), timeoutSeconds: 0.3 }), /timed out/);
		// Restic goes on trying its storage, and says why each time.
		await assert.rejects(snapshots({ ...optionsFor("/away"), timeoutSeconds: 1 }), (error: ResticError) => {
			assert.equal(error.reason.key, "noStorage");
			assert.equal(error.message, "Stat: key=*** no");
			return true;
		});
	});

	it("waits for storage that is slow but gets through each time", async () => {
		assert.equal((await snapshots(optionsFor("/throttled"))).total, 2);
	});
});

describe("restore drills", () => {
	const drill = (location: string, request: DrillRequest) =>
		runDrill(request, join(dir, "drills", "one"), 20, optionsFor(location), context, noProgress);

	it("escapes names into patterns that match only themselves", () => {
		assert.equal(literalPattern("/a/we[i]rd *?\\"), "/a/we\\[i\\]rd \\*\\?\\\\");
		assert.equal(patternLine("/a/$HOME"), "/a/$$HOME");
	});

	it("reads the hashes of any file name", () => {
		const hash = "a".repeat(64);
		assert.deepEqual(hashLine(`${hash}  ./a b/c.txt`), ["/a b/c.txt", hash]);
		assert.deepEqual(hashLine(`\\${hash}  ./a\\nb\\\\n`), ["/a\nb\\n", hash]);
		assert.equal(hashLine("sha256sum: ./x: Permission denied"), undefined);
	});

	it("passes with a fingerprint that depends on content alone, and leaves nothing behind", async () => {
		useFake();
		const whole = await drill("/repo", sample(10));
		assert.deepEqual([whole.outcome, whole.files, whole.totalFiles, whole.bytes], ["succeeded", 2, 2, 11]);
		assert.match(whole.fingerprint ?? "", /^[0-9a-f]{64}$/);
		const path = await drill("/repo", sample(1, { scope: { kind: "path", path: "/" } }));
		assert.equal(path.fingerprint, whole.fingerprint);
		assert.deepEqual(readdirSync(join(dir, "drills")), []);
	});

	it("fails when a file is missing, though Restic reported success", async () => {
		useFake();
		const result = await drill("/lossy", sample(10));
		assert.deepEqual([result.outcome, result.files, result.totalFiles], ["failed", 1, 2]);
		assert.match(result.problem ?? "", /\/home\/a\.txt: missing/);
		assert.equal(result.fingerprint, "");
	});

	it("skips what is over its limit", async () => {
		useFake();
		const tiny = { ...sample(1, { scope: { kind: "path", path: "/" } }), maxMiB: 0.000001 };
		await assert.rejects(drill("/repo", tiny), /larger than/);
		assert.equal(existsSync(join(dir, "drills")), false);
	});
});

describe("runs", () => {
	beforeEach(useFake);
	const plan = (extra: Partial<Plan>): Plan => ({ ...EMPTY_PLAN, paths: ["/home"], ...extra });

	it("backs up with progress, and warns of files it couldn't read", async () => {
		const log = join(dir, "log");
		process.env.FAKE_RESTIC_LOG = log;
		const seen: unknown[] = [];
		const options = optionsFor("/repo");
		const whole = await runBackup(plan({ excludes: ["*.tmp"], tags: ["-x"] }), options, ({ percent, files }) =>
			seen.push([percent, files]),
		);
		assert.deepEqual(seen, [[50, 2]]);
		assert.deepEqual(
			[whole.outcome, whole.snapshot, whole.files, whole.changed, whole.stored],
			["succeeded", "e".repeat(64), 4, 3, 30],
		);
		assert.match(readFileSync(log, "utf8"), /--retry-lock 5m backup --exclude=\*\.tmp --tag=-x -- \/home\n/);
		const some = await runBackup(plan({ paths: ["/unreadable"] }), options, noProgress);
		assert.deepEqual([some.outcome, some.problem], ["warning", "/unreadable/x: permission denied"]);
		const same = await runBackup(plan({ skipUnchanged: true }), options, noProgress);
		assert.deepEqual([same.outcome, same.snapshot], ["succeeded", ""]);
	});

	it("checks, and says what Restic suggests", async () => {
		const log = join(dir, "log");
		process.env.FAKE_RESTIC_LOG = log;
		assert.equal((await runCheck(5, optionsFor("/repo"), noProgress)).outcome, "succeeded");
		assert.match(readFileSync(log, "utf8"), /check --read-data-subset 5%/);
		const broken = await runCheck(0, optionsFor("/broken"), noProgress);
		assert.equal(broken.outcome, "failed");
		assert.match(broken.problem ?? "", /pack is gone .*repair index/);
	});

	it("cleans up by the policy, never emptying a group", async () => {
		const done = await runForget(DEFAULT_POLICY, optionsFor("/repo"), noProgress);
		assert.deepEqual([done.outcome, done.removed, done.stored], ["succeeded", 1, 700]);
		const emptying = { ...DEFAULT_POLICY, daily: 0, weekly: 0, monthly: 0, tags: ["none"] };
		const refusal = await runForget(emptying, optionsFor("/repo"), noProgress);
		assert.equal(refusal.outcome, "failed");
		assert.match(refusal.problem ?? "", /removed none/);
	});

	it("says what a repository takes, and keeps lines whole", async () => {
		assert.deepEqual(await stats(optionsFor("/repo")), { snapshots: 2, stored: 100, uncompressed: 250 });
		const lines: string[] = [];
		const splitter = lineSplitter((line) => lines.push(line));
		for (const part of ["a", "b\nc", "\n\nd", "e"]) splitter.push(part);
		splitter.end();
		assert.deepEqual(lines, ["ab", "c", "", "de"]);
	});
});

describe("schedules", () => {
	const at = (schedule: Partial<Schedule>, after: string) => {
		const next = nextRun({ every: "daily", at: "02:30", weekday: 1, ...schedule }, new Date(after));
		if (next === undefined) return undefined;
		const two = (value: number) => String(value).padStart(2, "0");
		return `${two(next.getMonth() + 1)}-${two(next.getDate())} ${two(next.getHours())}:${two(next.getMinutes())}`;
	};

	it("finds the next time after one, never that one itself", () => {
		// 2026-12-23 is a Wednesday. Times without a zone are the server's own.
		assert.equal(at({}, "2026-12-23T02:29:59"), "12-23 02:30");
		assert.equal(at({}, "2026-12-23T02:30:00"), "12-24 02:30");
		assert.equal(at({ every: "hourly" }, "2026-12-23T23:30:00"), "12-24 00:30");
		assert.equal(at({ every: "hourly" }, "2026-12-23T23:10:00"), "12-23 23:30");
		assert.equal(at({ every: "weekly" }, "2026-12-23T12:00:00"), "12-28 02:30");
		assert.equal(at({ every: "weekly" }, "2026-12-28T03:00:00"), "01-04 02:30");
		assert.equal(at({ every: "monthly" }, "2026-12-01T01:00:00"), "12-01 02:30");
		assert.equal(at({ every: "monthly" }, "2026-12-31T12:00:00"), "01-01 02:30");
		assert.equal(at({ every: "off" }, "2026-12-23T12:00:00"), undefined);
		assert.equal(dueAt({ every: "daily", at: "02:30", weekday: 0 }, ""), undefined);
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
		const drill = (request: DrillRequest) =>
			runDrill(request, join(dir, "drills", "one"), minor, options, context, noProgress);
		const all = await drill(sample(100));
		assert.deepEqual([all.outcome, all.files, all.totalFiles, all.problem], ["succeeded", 5, 5, ""]);
		const folder = await drill(sample(1, { scope: { kind: "path", path: "/docs" } }));
		assert.deepEqual([folder.outcome, folder.files], ["succeeded", 3]);
		assert.deepEqual(readdirSync(join(dir, "drills")), []);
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
		const result = await runDrill(
			sample(100),
			join(dir, "drills", "one"),
			await checkVersion(optionsFor(location)),
			optionsFor(location),
			context,
			noProgress,
		);
		assert.equal(result.outcome, "failed");
		// The damaged file is on disk in its full size.
		assert.deepEqual([result.files, result.totalFiles], [4, 5]);
		assert.match(result.problem ?? "", /blob\.bin/);
		assert.equal((await runCheck(100, optionsFor(location), noProgress)).outcome, "failed");
	});

	it("is made, backed up to, restored from and cleaned up", async () => {
		const options = optionsFor(join(dir, "made"));
		await assert.rejects(repositoryId(options), { code: 10 });
		await initialise(options);
		assert.match(await repositoryId(options), /^[0-9a-f]{64}$/);
		const source = join(dir, "source");
		mkdirSync(join(source, "sub"), { recursive: true });
		writeFileSync(join(source, "a.txt"), "one");
		writeFileSync(join(source, "sub", "odd [1] *.txt"), "two");
		writeFileSync(join(source, "x.tmp"), "no");
		const plan = { ...EMPTY_PLAN, paths: [source], excludes: ["*.tmp"] };
		const first = await runBackup(plan, options, noProgress);
		assert.deepEqual([first.outcome, first.files, first.changed], ["succeeded", 2, 2]);
		writeFileSync(join(source, "a.txt"), "changed");
		assert.equal((await runBackup(plan, options, noProgress)).changed, 1);
		assert.equal((await runCheck(100, options, noProgress)).outcome, "succeeded");

		const target = join(dir, "target");
		const restore = (path: string, overwrite: "never" | "always") =>
			runRestore({ snapshot: "latest", path, target, overwrite }, options, noProgress);
		assert.equal((await restore(join(source, "sub", "odd [1] *.txt"), "never")).outcome, "succeeded");
		assert.deepEqual(readdirSync(target), ["odd [1] *.txt"]);
		writeFileSync(join(target, "a.txt"), "mine");
		assert.equal((await restore(source, "never")).outcome, "warning");
		assert.equal(readFileSync(join(target, "a.txt"), "utf8"), "mine");
		assert.equal((await restore(source, "always")).outcome, "succeeded");
		assert.equal(readFileSync(join(target, "a.txt"), "utf8"), "changed");
		await assert.rejects(restore("/none", "never"), /isn't in the snapshot/);

		const none = { ...DEFAULT_POLICY, daily: 0, weekly: 0, monthly: 0 };
		const tagged = { ...none, tags: ["none"] };
		assert.deepEqual((await checkRetention(tagged, options)).groups[0]?.keep, 0);
		assert.equal((await runForget(tagged, options, noProgress)).outcome, "failed");
		// A stricter policy is another cleanup than the one a person has seen; the same one stays the same.
		const [one, two] = await Promise.all([1, 2].map((last) => checkRetention({ ...none, last }, options)));
		assert.notEqual(one?.due, two?.due);
		assert.equal((await checkRetention({ ...none, last: 1 }, options)).due, one?.due);
		const cleaned = await runForget({ ...none, last: 1 }, options, noProgress);
		assert.deepEqual([cleaned.outcome, cleaned.removed], ["succeeded", 1]);
		assert.equal((await stats(options)).snapshots, 1);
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
	/** This device, as the owner is let in on it. */
	const device = async (ctx: Ctx<PiRoamPrincipal>): Promise<MachineId> => {
		const { machines } = await ctx.get(Machines, { workspace: h.workspace });
		let found: MachineId | undefined;
		// Followed only while it is waited on.
		await until(
			machines,
			({ rows }) => {
				found = rows[0]?.machine;
				return found !== undefined;
			},
			within("the machines", ctx),
		);
		return found!;
	};
	const connect = (location = "/repo", { password = PASSWORD, create = false } = {}) =>
		holding(owner, async (ref, ctx) => {
			await until(ref.connection!, () => ref.connect !== undefined, within("Edit", ctx));
			await ref.connect!({ machine: await device(ctx), create, location, password, credentials: [] }, ctx);
		});
	/** Waits for the newest run to end; the run. */
	const ended = async (ref: Reference<typeof RepositoryKind.contract>, ctx: Ctx<PiRoamPrincipal>): Promise<Run> => {
		await until(ref.runs!, ([last]) => last !== undefined && last.outcome !== "running", within("the run", ctx));
		await until(ref.progress!, (progress) => progress === null, within("the end", ctx));
		return ref.runs!.value[0]!;
	};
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
		await refused(connect("/repo", { password: "wrong pw" }), "invalid", "wrongPassword");
		await refused(connect("/nowhere"), "invalid", "noRepository");
		await holding(owner, async (ref, ctx) => {
			assert.equal(ref.connection!.value, null);
			await refused(ref.snapshots!({}, ctx), "invalid", "notConnected");
			await refused(ref.backup!({}, ctx), "invalid", "notConnected");
		});
		await connect();
		await holding(owner, async (ref, ctx) => {
			await until(ref.connection!, (value) => value !== null, within("the connection", ctx));
			const machine = await device(ctx);
			assert.deepEqual(ref.connection!.value, { machine, location: "/repo", repositoryId: "c".repeat(64) });
			assert.equal((await ref.snapshots!({}, ctx)).total, 2);
			assert.equal((await ref.stats!({}, ctx)).stored, 100);
			await ref.disconnect!({}, ctx);
			await until(ref.connection!, (value) => value === null, within("the disconnect", ctx));
		});
	});

	it("needs the machine's own permission for what reaches its files", async () => {
		await connect();
		const ann = await person(t, { name: "Ann", in: [h.workspace] }, context);
		const machine = await holding(owner, (_ref, ctx) => device(ctx));
		const things = await thingsStore(t.host, context);
		const party = { kind: "person", person: ann.person } as const;
		await things.setRole(
			{
				workspace: h.workspace,
				thing: machine,
				party,
				role: "none",
				source: { kind: "manual" },
				by: { kind: "person", person: owner.person },
			},
			context,
		);
		await holding(ann, async (ref, ctx) => {
			await until(ref.connection!, () => ref.connect !== undefined, within("Edit", ctx));
			const args = { machine, create: false, location: "/repo", password: PASSWORD, credentials: [] };
			const forbidden = async (call: Promise<unknown>) => {
				await refused(call, "forbidden");
			};
			await forbidden(ref.connect!(args, ctx));
			await forbidden(ref.setPlan!({ ...EMPTY_PLAN, paths: ["/etc"] }, ctx));
			await forbidden(
				ref.restoreTo!({ snapshot: "latest", path: "/home", target: join(dir, "x"), overwrite: "never" }, ctx),
			);
			// What the repository holds already, and its policy, are an Editor's.
			await ref.setPolicy!({ ...DEFAULT_POLICY, last: 3 }, ctx);
			await until(ref.policy!, ({ last }) => last === 3, within("the policy", ctx));
			await ref.check!({ percent: 0 }, ctx);
			assert.equal((await ended(ref, ctx)).outcome, "succeeded");
		});
	});

	it("runs a backup by the plan, a cleanup and an unlock, each in the history", async () => {
		await connect();
		await holding(owner, async (ref, ctx) => {
			await refused(ref.backup!({}, ctx), "invalid", "noPlan");
			await refused(ref.setPlan!({ ...EMPTY_PLAN, paths: ["home"] }, ctx), "invalid", "badPlanPath");
			await ref.setPlan!({ ...EMPTY_PLAN, paths: ["/home"] }, ctx);
			const id = await ref.backup!({}, ctx);
			const backup = await ended(ref, ctx);
			assert.deepEqual([backup.id, backup.kind, backup.cause, backup.files], [id, "backup", "person", 4]);
			// A report from before a change to the policy, or a new snapshot, doesn't stand for what would go now.
			await refused(ref.forget!({ due: "" }, ctx), "invalid", "dueChanged");
			const { due } = await ref.checkRetention!({}, ctx);
			await ref.forget!({ due }, ctx);
			await until(ref.runs!, ([last]) => last?.kind === "forget", within("the cleanup", ctx));
			assert.equal((await ended(ref, ctx)).removed, 1);
			await ref.unlock!({}, ctx);
			await until(ref.runs!, ([last]) => last?.kind === "unlock", within("the unlock", ctx));
			assert.equal((await ended(ref, ctx)).outcome, "succeeded");
			assert.equal(ref.runs!.value.length, 3);
		});
	});

	it("refuses a restore into Pi's own data, and into a relative folder", async () => {
		await connect();
		await holding(owner, async (ref, ctx) => {
			const to = (target: string) =>
				ref.restoreTo!({ snapshot: "latest", path: "/home", target, overwrite: "never" }, ctx);
			await until(ref.connection!, (value) => value !== null, within("the connection", ctx));
			await refused(to("home"), "invalid", "badTarget");
			await refused(to(join(t.dataDir, "new", "folder")), "invalid", "targetHidden");
			const link = join(dir, "link");
			await symlink(t.dataDir, link);
			await refused(to(join(link, "new")), "invalid", "targetHidden");
			await to(join(dir, "out"));
			const run = await ended(ref, ctx);
			assert.deepEqual([run.kind, run.outcome], ["restore", "succeeded"]);
			assert.equal(readFileSync(join(dir, "out", "home", "a.txt"), "utf8"), "hello");
		});
	});

	it("gives agents the backups, checks and drills, not the connection, plan or cleanup", async () => {
		await connect();
		await holding(owner, async (ref, ctx) => {
			await ref.setPlan!({ ...EMPTY_PLAN, paths: ["/home"] }, ctx);
		});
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
			const drill = await ended(ref, ctx);
			assert.deepEqual([drill.kind, drill.cause, drill.outcome, drill.files], ["drill", "agent", "succeeded", 2]);
		});
		await script(`return await ${tools}backup({ ${target} });`);
		await holding(owner, async (ref, ctx) => {
			await until(ref.runs!, ([last]) => last?.kind === "backup", within("the backup", ctx));
			await ended(ref, ctx);
		});
		assert.match(await script(`return await ${tools}status({ ${target} });`), /"kind":\s*"backup"/);
		// The session is Editor here, as an agent is of what is made in its session: a restore still needs a person's yes.
		const wanted = `{ ${target}, snapshot: "latest", path: "/home", target: ${JSON.stringify(join(dir, "x"))} }`;
		assert.match(await script(`return await ${tools}restore(${wanted});`), /not recover it/);
		for (const none of ["connect", "forget", "setPlan", "setSchedules", "unlock"])
			assert.match(await script(`return typeof ${tools}${none};`), /undefined|not a function|no tool/i, none);
	});

	it("shows only the runs of the repository connected now, and leaves no schedule on for another", async () => {
		await connect();
		await holding(owner, async (ref, ctx) => {
			await ref.drill!(sample(1), ctx);
			assert.equal((await ended(ref, ctx)).outcome, "succeeded");
			const daily = { every: "daily", at: "04:00", weekday: 0 } as const;
			await ref.setSchedules!({ ...DEFAULT_SCHEDULES, forget: daily }, ctx);
			await until(ref.next!, ({ forget }) => forget !== null, within("the schedule", ctx));
		});
		await connect("/repo");
		await holding(owner, async (ref, ctx) => {
			await until(ref.next!, ({ forget }) => forget !== null, within("the same repository", ctx));
		});
		await connect("/other");
		await holding(owner, async (ref, ctx) => {
			await until(ref.runs!, (runs) => runs.length === 0, within("the other repository", ctx));
			assert.equal(ref.schedules!.value.forget.every, "off");
			assert.equal(ref.next!.value.forget, null);
		});
		await connect("/repo");
		await holding(owner, async (ref, ctx) => {
			await until(ref.runs!, ([last]) => last?.outcome === "succeeded", within("the first one again", ctx));
		});
	});

	it("runs one at a time, cancels it, and reads one cut off by a stop as interrupted", async () => {
		await connect("/endless");
		await holding(owner, async (ref, ctx) => {
			await ref.setPlan!({ ...EMPTY_PLAN, paths: ["/home"] }, ctx);
			await ref.backup!({}, ctx);
			await refused(ref.backup!({}, ctx), "invalid", "busy");
			await until(ref.progress!, (progress) => progress?.percent === 50, within("the progress", ctx));
			await ref.cancelRun!({}, ctx);
			assert.equal((await ended(ref, ctx)).outcome, "cancelled");
			await t.host.root(async (root) => {
				const left = { ...ref.runs!.value[0]!, id: "left", outcome: "running" as const, finishedAt: null };
				await (await root.get(ResticStore, {})).putRun({ repository, run: left }, root);
			}, context);
			await until(ref.runs!, ([last]) => last?.outcome === "interrupted", within("the leftover", ctx));
		});
	});

	it("starts what fell due while the server was off, once", async () => {
		const longAgo = new Date(Date.now() - 5 * 86_400_000).toISOString();
		await connect();
		await holding(owner, async (ref, ctx) => {
			const daily = { every: "daily", at: "04:00", weekday: 0 } as const;
			await ref.setSchedules!({ ...DEFAULT_SCHEDULES, backup: daily }, ctx);
			// Nothing was due while there was nothing to back up.
			await t.host.root(async (root) => {
				await (await root.get(ResticStore, {})).setFired({ repository, scheduled: "backup", at: longAgo }, root);
			}, context);
			await ref.setPlan!({ ...EMPTY_PLAN, paths: ["/home"] }, ctx);
			await until(ref.next!, ({ backup }) => backup !== null, within("the schedule", ctx));
			assert.ok(Date.parse(ref.next!.value.backup!) > Date.now());
		});
		await t.host.root(async (root) => {
			await (await root.get(ResticStore, {})).setFired({ repository, scheduled: "backup", at: longAgo }, root);
		}, context);
		t = await t.restart(context);
		await holding(owner, async (ref, ctx) => {
			const run = await ended(ref, ctx);
			assert.deepEqual([run.kind, run.cause, run.outcome], ["backup", "schedule", "succeeded"]);
			assert.equal(ref.runs!.value.length, 1);
			await until(ref.next!, ({ backup }) => Date.parse(backup ?? "") > Date.now(), within("the next one", ctx));
		});
	});
});
