import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import {
	type Connection,
	DEFAULT_POLICY,
	type Drill,
	type DrillRequest,
	type DrillStage,
	type Policy,
	RepositoryKind,
	RepositoryView,
	type Snapshot,
} from "../contract.ts";
import { formatBytes } from "../format.ts";
import { crumbs } from "../repository-view.tsx";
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

const finished = (id: string, extra: Partial<Drill>): Drill => ({
	id,
	repositoryId: "c".repeat(64),
	snapshot: NEWER.id,
	scope: { kind: "path", path: "/home" },
	startedAt: "2026-12-21T04:00:00Z",
	finishedAt: "2026-12-21T04:01:00Z",
	outcome: "passed",
	expected: 2,
	verified: 2,
	bytes: 2_048,
	fingerprint: "f".repeat(64),
	problem: "",
	...extra,
});

let page: PageStandIns;
let requests: DrillRequest[];
let listed: string[];
let compared: { from: string; to: string }[];
let cancels: number;
const connection = standInValue<Connection | null>(null);
const policy = standInValue<Policy>(DEFAULT_POLICY);
const drills = standInValue<Drill[]>([]);
const stage = standInValue<DrillStage | null>(null);

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const press = async (selector: string) => {
	await waitFor(() => assert.ok($(selector) !== null, selector));
	await page.user.click($(selector)!);
};

beforeEach(async () => {
	requests = [];
	listed = [];
	compared = [];
	cancels = 0;
	connection.set({ location: "/srv/backups", repositoryId: "c".repeat(64) });
	policy.set(DEFAULT_POLICY);
	drills.set([]);
	stage.set(null);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: repository, kind: RepositoryKind.name, name: "NAS", ticks: ["read", "drill", "edit"] }],
			},
			serve: [
				standIn(RepositoryKind, ({ self }) => ({
					connection: () => connection.watch(self),
					policy: () => policy.watch(self),
					drills: () => drills.watch(self),
					stage: () => stage.watch(self),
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
					startDrill: async (request) => {
						requests.push(request);
						stage.set("restoring");
						return "d1";
					},
					cancelDrill: async () => {
						cancels++;
						stage.set(null);
						return null;
					},
					connect: async () => null,
					disconnect: async () => null,
					setPolicy: async (next) => {
						policy.set(next);
						return null;
					},
				})),
			],
			builtIns: ["things"],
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
		await waitFor(() => assert.ok($("[data-restic-stage=restoring]") !== null));
		assert.deepEqual(requests, [{ snapshot: NEWER.id, scope: { kind: "path", path: "/home" }, maxMiB: 1_024 }]);
		await press("[data-restic-cancel]");
		await waitFor(() => assert.ok($("[data-restic-start]") !== null));
		assert.equal(cancels, 1);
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
		await press("[data-restic-tab=drills]");
		await page.screen.findByText("No drills yet.");
		drills.set([
			finished("d2", { outcome: "failed", verified: 1, fingerprint: "", problem: "/home/a.txt: missing" }),
			finished("d1", {}),
		]);
		await page.screen.findByText("/home/a.txt: missing");
		assert.match($("[data-restic-drill=failed]")?.textContent ?? "", /1 of 2 files verified/);
		assert.doesNotMatch($("[data-restic-drill=failed]")?.textContent ?? "", /Fingerprint/);
		assert.match($("[data-restic-drill=passed]")?.textContent ?? "", /Fingerprint ffff/);
	});

	it("offers a reader no drill, and points to settings while disconnected", async () => {
		page.behavior.setTicks(repository, ["read"]);
		await press("[data-restic-tab=drills]");
		await page.screen.findByText("No drills yet.");
		assert.ok($("[data-restic-start]") === null);
		connection.set(null);
		await waitFor(() => assert.ok($("[data-restic-disconnected]") !== null));
		assert.match($("[data-restic-open-settings]")?.getAttribute("href") ?? "", /settings/);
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
});
