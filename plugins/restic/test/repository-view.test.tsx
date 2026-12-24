import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import {
	type Connection,
	DEFAULT_POLICY,
	DEFAULT_SCHEDULES,
	type DrillRequest,
	EMPTY_PLAN,
	messages,
	type NextRuns,
	type Policy,
	type Progress,
	RepositoryKind,
	RepositoryView,
	type RestoreRequest,
	type Run,
	type Snapshot,
} from "../contract.ts";
import { formatBytes, formatDuration } from "../format.ts";
import { scheduleOf } from "../settings.tsx";
import { crumbs } from "../snapshots-tab.tsx";
import resticWeb from "../web.tsx";

const pi = ids.workspace("pi");
const repository = ids.thing("r1", RepositoryKind);

function Page() {
	return <PageView current page={usePageView()} />;
}

const snapshot = (digit: string, day: string): Snapshot => ({
	id: digit.repeat(64),
	shortId: digit.repeat(8),
	time: `2026-12-${day}T03:00:00Z`,
	host: "nas",
	user: "root",
	paths: ["/home"],
	tags: digit === "b" ? ["nightly"] : [],
	files: 2,
	bytes: 2_048,
});
const NEWER = snapshot("b", "21");
const OLDER = snapshot("a", "20");

const finished = (id: string, extra: Partial<Run>): Run => ({
	id,
	repositoryId: "c".repeat(64),
	kind: "drill",
	cause: "person",
	startedAt: "2026-12-21T04:00:00Z",
	finishedAt: "2026-12-21T04:01:00Z",
	outcome: "succeeded",
	snapshot: NEWER.id,
	path: "/home",
	target: "",
	files: 2,
	totalFiles: 2,
	changed: 0,
	bytes: 2_048,
	stored: 0,
	percent: 0,
	removed: 0,
	fingerprint: "f".repeat(64),
	problem: "",
	...extra,
});
const working = (extra: Partial<Progress>): Progress => ({
	run: "d1",
	kind: "drill",
	phase: "working",
	percent: 42,
	files: 1,
	totalFiles: 2,
	bytes: 1_024,
	totalBytes: 2_048,
	secondsLeft: 90,
	current: "",
	...extra,
});

let page: PageStandIns;
let requests: DrillRequest[];
let restores: RestoreRequest[];
let listed: string[];
let compared: { from: string; to: string }[];
/** The other calls, by name. */
let calls: string[];
/** Whether a backup is refused. */
let refuse: boolean;
const connection = standInValue<Connection | null>(null);
const policy = standInValue<Policy>(DEFAULT_POLICY);
const runs = standInValue<Run[]>([]);
const progress = standInValue<Progress | null>(null);
const NEXT: NextRuns = { backup: "2026-12-22T03:00:00Z", forget: null, check: null, timeZone: "UTC" };
const next = standInValue<NextRuns>(NEXT);

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const press = async (selector: string) => {
	await waitFor(() => assert.ok($(selector) !== null, selector));
	await page.user.click($(selector)!);
};

beforeEach(async () => {
	requests = [];
	listed = [];
	compared = [];
	restores = [];
	calls = [];
	refuse = false;
	connection.set({ machine: ids.thing("m1", Machine), location: "/srv/backups", repositoryId: "c".repeat(64) });
	policy.set(DEFAULT_POLICY);
	runs.set([]);
	progress.set(null);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{ thing: repository, kind: RepositoryKind.name, name: "NAS", ticks: ["read", "run", "recover", "edit"] },
				],
			},
			serve: [
				standIn(RepositoryKind, ({ self }) => ({
					connection: () => connection.watch(self),
					policy: () => policy.watch(self),
					plan: () => self.derive([connection.watch(self)], () => EMPTY_PLAN),
					schedules: () => self.derive([connection.watch(self)], () => DEFAULT_SCHEDULES),
					next: () => next.watch(self),
					runs: () => runs.watch(self),
					progress: () => progress.watch(self),
					stats: async () => ({ snapshots: 2, stored: 2_048, uncompressed: 4_096 }),
					snapshots: async () => ({ snapshots: [NEWER, OLDER], total: 2 }),
					list: async ({ path }) => {
						listed.push(path);
						const entry = (name: string, type: string) => ({
							name,
							path: path === "/" ? `/${name}` : `${path}/${name}`,
							type,
							size: type === "file" ? 5 : null,
							modified: NEWER.time,
							permissions: "",
						});
						const entries = path === "/" ? [entry("home", "dir")] : [entry("a.txt", "file")];
						return { snapshot: NEWER.id, path, entries, total: entries.length };
					},
					diff: async ({ from, to }) => {
						compared.push({ from, to });
						return {
							from,
							to,
							added: 1,
							removed: 0,
							changed: 0,
							addedBytes: 11,
							removedBytes: 0,
							changes: [{ path: "/home/new", kind: "added" as const, modifier: "+" }],
							total: 1,
						};
					},
					checkRetention: async () => ({
						checkedAt: NEWER.time,
						due: "d0e",
						groups: [
							{
								host: "nas",
								paths: ["/home"],
								tags: [],
								newest: NEWER.time,
								stale: true,
								keep: 1,
								remove: 1,
								removable: [OLDER],
							},
						],
					}),
					drill: async (request) => {
						requests.push(request);
						progress.set(working({}));
						return "d1";
					},
					restoreTo: async (request) => {
						restores.push(request);
						return "r1";
					},
					backup: async () => {
						if (refuse)
							throw invalid("args", "restic: nothing to back up is set", {
								message: messages.message("noPlan"),
							});
						calls.push("backup");
						progress.set(working({ kind: "backup", current: "/home/a.txt" }));
						return "b1";
					},
					check: async ({ percent }) => {
						calls.push(`check ${percent}`);
						return "c1";
					},
					forget: async ({ due }) => {
						calls.push(`forget ${due}`);
						return "f1";
					},
					unlock: async () => "u1",
					cancelRun: async () => {
						calls.push("cancel");
						progress.set(null);
						return null;
					},
					setPlan: async () => null,
					setSchedules: async () => null,
					connect: async () => null,
					disconnect: async () => null,
					setPolicy: async (next) => {
						policy.set(next);
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "restic", facet: resticWeb }],
			address: `/w/${pi}/t/${repository}?view=${RepositoryView}`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(async () => {
	assert.deepEqual(page.errors, []);
	await page.close(context);
});

describe("the repository's page", () => {
	it("filters snapshots, walks one's folders and starts a drill of the folder shown", async () => {
		await waitFor(() => assert.equal($("[data-restic-snapshots]")?.dataset.resticSnapshots, "2"));
		await page.user.type(await page.screen.findByPlaceholderText("Filter by host, path or tag"), "nightly");
		await waitFor(() => assert.equal($("[data-restic-snapshots]")?.dataset.resticSnapshots, "1"));
		await press("[data-restic-browse=bbbbbbbb]");
		await page.user.click(await page.screen.findByRole("button", { name: "home/" }));
		await page.screen.findByText("a.txt");
		// StrictMode mounts twice: the top may have been asked for twice.
		assert.deepEqual([...new Set(listed)], ["/", "/home"]);
		await press("[data-restic-drill-folder]");
		await press("[data-restic-start]");
		await waitFor(() => assert.ok($("[data-restic-progress=drill]") !== null));
		assert.deepEqual(requests, [{ snapshot: NEWER.id, scope: { kind: "path", path: "/home" }, maxMiB: 1_024 }]);
		await press("[data-restic-cancel]");
		await waitFor(() => assert.ok($("[data-restic-progress]") === null));
		assert.deepEqual(calls, ["cancel"]);
	});

	it("restores one file to the folder named, leaving what is there alone", async () => {
		await press("[data-restic-browse=bbbbbbbb]");
		await page.user.click(await page.screen.findByRole("button", { name: "home/" }));
		await press("[data-restic-restore-file='/home/a.txt']");
		await page.user.type(await page.screen.findByPlaceholderText("/srv/restored"), "/tmp/back");
		await press("[data-restic-restore-start]");
		await waitFor(() => assert.ok($("[data-restic-restore]") === null));
		assert.deepEqual(restores, [
			{ snapshot: NEWER.id, path: "/home/a.txt", target: "/tmp/back", overwrite: "never" },
		]);
	});

	it("backs up, and shows how far it is on every tab", async () => {
		await press("[data-restic-backup]");
		await waitFor(() => assert.match($("[data-restic-progress=backup]")?.textContent ?? "", /1 of 2 files/));
		assert.match($("[data-restic-progress]")?.textContent ?? "", /1\.0 KiB of 2\.0 KiB · 1 min 30 s left/);
		await press("[data-restic-tab=activity]");
		assert.ok($("[data-restic-progress=backup]") !== null);
		assert.ok($("[data-restic-next=backup]") !== null);
		assert.equal($("[data-restic-backup]")?.hasAttribute("disabled"), true);
	});

	it("cleans up only once it is confirmed", async () => {
		await press("[data-restic-tab=retention]");
		await waitFor(() => assert.ok($("[data-restic-check]") !== null));
		// Not before what it would remove has been shown.
		assert.ok($("[data-restic-forget]") === null);
		await press("[data-restic-check]");
		await press("[data-restic-forget]");
		await waitFor(() => assert.ok($("[data-restic-forget-confirm]") !== null));
		assert.deepEqual(calls, []);
		await page.user.click(await page.screen.findByRole("button", { name: "Clean up" }));
		await waitFor(() => assert.deepEqual(calls, ["forget d0e"]));
	});

	it("compares the two newest snapshots, the older one first", async () => {
		await waitFor(() => assert.ok($("[data-restic-snapshots]") !== null));
		await press("[data-restic-tab=compare]");
		await press("[data-restic-compare]");
		await page.screen.findByText("/home/new");
		assert.deepEqual(compared, [{ from: OLDER.id, to: NEWER.id }]);
	});

	it("says what retention needs", async () => {
		await press("[data-restic-tab=retention]");
		await press("[data-restic-check]");
		await page.screen.findByText("1 without a recent snapshot · 1 due for removal");
		assert.ok($("[data-restic-group=stale]") !== null);
	});

	it("shows a failed drill with its problem and no fingerprint, live", async () => {
		await press("[data-restic-tab=verify]");
		await page.screen.findByText("None yet.");
		runs.set([
			finished("d2", { outcome: "failed", files: 1, fingerprint: "", problem: "/home/a.txt: missing" }),
			finished("d1", {}),
			finished("b1", { kind: "backup" }),
		]);
		await page.screen.findByText("/home/a.txt: missing");
		assert.match($("[data-restic-outcome=failed]")?.textContent ?? "", /1 of 2 files verified/);
		assert.doesNotMatch($("[data-restic-outcome=failed]")?.textContent ?? "", /Fingerprint/);
		assert.match($("[data-restic-outcome=succeeded]")?.textContent ?? "", /Fingerprint ffff/);
		assert.ok($("[data-restic-run=backup]") === null);
		await press("[data-restic-tab=activity]");
		await waitFor(() => assert.ok($("[data-restic-run=backup]") !== null));
	});

	it("offers a reader nothing to run, and points to settings while disconnected", async () => {
		page.behavior.setTicks(repository, ["read"]);
		await press("[data-restic-tab=verify]");
		await page.screen.findByText("None yet.");
		for (const act of ["start", "verify", "backup"]) assert.ok($(`[data-restic-${act}]`) === null, act);
		await press("[data-restic-tab=retention]");
		assert.ok($("[data-restic-forget]") === null);
		await press("[data-restic-tab=snapshots]");
		await press("[data-restic-browse=bbbbbbbb]");
		await page.user.click(await page.screen.findByRole("button", { name: "home/" }));
		await page.screen.findByText("a.txt");
		assert.ok($("[data-restic-restore-file]") === null && $("[data-restic-restore-folder]") === null);
		connection.set(null);
		await waitFor(() => assert.ok($("[data-restic-disconnected]") !== null));
		assert.match($("[data-restic-open-settings]")?.getAttribute("href") ?? "", /settings/);
	});

	it("says why a run was refused", async () => {
		refuse = true;
		await press("[data-restic-backup]");
		await page.screen.findByText("Choose what to back up in the settings first.");
	});
});

describe("formatting", () => {
	it("writes sizes and folder trails", () => {
		assert.deepEqual([0, 1_023, 1_536, 5 * 1024 ** 3].map(formatBytes), ["0 B", "1023 B", "1.5 KiB", "5.0 GiB"]);
		assert.deepEqual(
			crumbs("/home/docs").map(({ path }) => path),
			["/", "/home", "/home/docs"],
		);
	});

	it("writes durations, and reads typed times", () => {
		assert.deepEqual([4.4, 90, 7_260].map(formatDuration), ["4 s", "1 min 30 s", "2 h 1 min"]);
		const draft = { every: "daily", weekday: 1, at: "2:05", minute: "7" } as const;
		assert.deepEqual(scheduleOf(draft), { every: "daily", weekday: 1, at: "02:05" });
		assert.deepEqual(scheduleOf({ ...draft, every: "hourly" }), { every: "hourly", weekday: 1, at: "00:07" });
		assert.equal(scheduleOf({ ...draft, at: "24:00" }), "badTime");
		assert.equal(scheduleOf({ ...draft, every: "hourly", minute: "60" }), "badMinute");
	});
});
