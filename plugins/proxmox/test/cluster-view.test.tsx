// The dashboard on a page of stand-ins: what each status shows, that whatever interrupts a guest or loses a snapshot
// asks first, that a viewer gets no buttons, and that a new certificate is shown before it is trusted.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type EpochMs } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView, useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { ClusterSettingsPart, SETTINGS_READ } from "../connection.tsx";
import {
	type BackupRow,
	type ChangeResult,
	ClusterKind,
	ClusterView,
	type GuestRow,
	type MetricPoint,
	type Overview,
	type SnapshotRow,
	type Status,
} from "../contract.ts";
import proxmoxWeb from "../web.tsx";

const pi = ids.workspace("pi");
const cluster = ids.thing("p1", ClusterKind);
const NOW = 1_798_000_000_000 as EpochMs;
const DONE: ChangeResult = { upid: "UPID:pve:1:2:3:qmstart:102:pi:", node: "pve", state: "done", detail: "" };

const guest = (vmid: number, name: string, rest: Partial<GuestRow>): GuestRow => ({
	...{ vmid, name, type: "qemu", node: "pve", status: "running", template: false, tags: [], lock: null },
	...{ cpu: 0.1, cpus: 2, memory: 5e8, maxMemory: 1e9, maxDisk: 1e10, uptime: 60 },
	...rest,
});
const OVERVIEW: Overview = {
	...{ cluster: "lab", quorate: true, version: "9.3.1", storages: [], tasks: [], readAt: NOW },
	nodes: [
		{
			...{ name: "pve", online: true, cpu: 0.2, cpus: 4, uptime: 60 },
			...{ memory: 1e9, maxMemory: 4e9, disk: 1e9, maxDisk: 4e9 },
		},
	],
	guests: [
		guest(101, "web", { tags: ["prod"] }),
		guest(102, "db", { status: "stopped" }),
		guest(201, "dns", { type: "lxc" }),
		guest(900, "base", { status: "stopped", template: true }),
	],
};
const SNAPSHOT: SnapshotRow = {
	name: "clean",
	description: "",
	parent: "",
	createdAt: NOW,
	memory: false,
	current: true,
};

const BACKUP: BackupRow = {
	...{ volid: "nas:backup/1", storage: "nas", node: "pve", vmid: 101, createdAt: NOW, size: 2048 },
	...{ notes: "before the upgrade", protected: true },
};
const EMPTY = { cpu: null, memory: null, maxMemory: null, netIn: null, netOut: null, diskRead: null, diskWrite: null };
const POINTS: MetricPoint[] = [
	{ ...EMPTY, at: NOW, cpu: 0.25, netIn: 1024, netOut: 1024 },
	{ ...EMPTY, at: (NOW + 60_000) as EpochMs },
	{ ...EMPTY, at: (NOW + 120_000) as EpochMs, cpu: 0.75, netIn: 0, netOut: 512 },
];

function Page() {
	return <PageView current page={usePageView()} />;
}

/** The Settings part by itself. */
function Settings() {
	const hold = useThing(ClusterKind, pi, cluster, SETTINGS_READ);
	return hold.kind === "ready" ? (
		<ClusterSettingsPart workspace={pi} thing={cluster} held={hold.held} readOnly={false} />
	) : null;
}

let page: PageStandIns;
let connectTo: (url: string) => void;
let show: (status: Status, overview: Overview | null) => void;
let changes: unknown[];
let connects: { url: string; tokenId: string; secret: string; fingerprint: string }[];
let answer: ChangeResult;
beforeEach(async () => {
	changes = [];
	connects = [];
	answer = DONE;
	const status = standInValue<Status>({ kind: "online" });
	const overview = standInValue<Overview | null>(OVERVIEW);
	const connection = standInValue({ url: "", tokenId: "", fingerprint: "" });
	connectTo = (url) => connection.set({ url, tokenId: "root@pam!pi", fingerprint: "AB:CD" });
	show = (nextStatus, nextOverview) => {
		status.set(nextStatus);
		overview.set(nextOverview);
	};
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: cluster, kind: ClusterKind.name, name: "Lab", ticks: ["read", "operate", "manage"] }],
			},
			serve: [
				standIn(ClusterKind, ({ self }) => ({
					status: () => status.watch(self),
					overview: () => overview.watch(self),
					agentAccess: () => standInValue<"ask" | "readonly">("ask").watch(self),
					connection: () => connection.watch(self),
					refresh: async () => null,
					snapshots: async () => [SNAPSHOT],
					backups: async () => ({ backups: [BACKUP], storages: ["nas"] }),
					metrics: async ({ timeframe }) => (timeframe === "hour" ? POINTS : []),
					look: async () => null,
					tokenMay: async () => ({ read: true, power: true, snapshot: false, backup: false, commands: false }),
					approvers: async () => ({ people: [], owners: [] }),
					run: async () => null,
					test: async () => ({
						...{ version: "9.3.1", milliseconds: 12 },
						may: { read: true, power: true, snapshot: false, backup: false, commands: false },
					}),
					task: async () => ({ state: "failed" as const, detail: "timeout", log: [] }),
					change: async (change) => {
						changes.push(change);
						return answer;
					},
					connect: async (target) => {
						connects.push(target);
						if (target.fingerprint !== "") return { kind: "connected" as const, version: "9.3.1" };
						const certificate = { fingerprint: "AB:CD", subject: "pve", issuer: "pve", validTo: "2027" };
						return { kind: "untrusted" as const, certificate };
					},
					disconnect: async () => null,
					setAgentAccess: async () => null,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.proxmox", facet: proxmoxWeb }],
			address: `/w/${pi}/t/${cluster}?view=${ClusterView}`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

const row = (vmid: number) => document.querySelector(`[data-proxmox-guest="${vmid}"]`);
const rows = () => document.querySelectorAll("[data-proxmox-guest]").length;
const click = async (selector: string, within: ParentNode | null = document) => {
	const found = await waitFor(() => {
		const element = within?.querySelector<HTMLElement>(selector);
		assert.ok(element, selector);
		return element;
	});
	await page.user.click(found);
};
const confirm = async (act: string) => {
	const dialog = await page.screen.findByRole("dialog");
	const button = [...dialog.querySelectorAll("button")].find((each) => each.textContent === act);
	assert.ok(button, act);
	await page.user.click(button);
};

it("starts a guest at once, but asks before it shuts one down", async () => {
	await page.screen.findByText("web");
	await click("[data-proxmox-power=start]", row(102));
	await waitFor(() =>
		assert.deepEqual(changes, [{ vmid: 102, guest: "db", change: { kind: "power", action: "start" } }]),
	);
	await click("[data-proxmox-power=shutdown]", row(101));
	await page.screen.findByText("Shut down web?");
	assert.equal(changes.length, 1, "nothing before the person confirms");
	await confirm("Shut down");
	await waitFor(() =>
		assert.deepEqual(changes[1], { vmid: 101, guest: "web", change: { kind: "power", action: "shutdown" } }),
	);
	assert.deepEqual(page.errors, []);
});

it("shows an editor what agents may do, without the connection", async () => {
	page.behavior.setTicks(cluster, ["read", "operate"]);
	page.render(<Settings />);
	await waitFor(() => assert.ok(document.querySelector("[data-proxmox-agents=ask]") !== null));
	assert.ok(document.querySelector("[data-proxmox-connect]") === null);
	assert.deepEqual(page.errors, []);
});

it("follows a change slower than its wait, and says how its task ended", async () => {
	answer = { ...DONE, state: "running" };
	const task = { upid: DONE.upid, node: "pve", type: "qmstart", target: "102", user: "pi", startedAt: NOW };
	const listed = (endedAt: EpochMs | null): Overview => ({
		...OVERVIEW,
		tasks: [{ ...task, endedAt, status: endedAt === null ? null : "timeout" }],
	});
	show({ kind: "online" }, listed(null));
	await click('[data-proxmox-guest="102"] [data-proxmox-power="start"]');
	await waitFor(() => assert.match(row(102)?.textContent ?? "", /still working on it/));
	show({ kind: "online" }, listed(NOW));
	await waitFor(() => assert.match(row(102)?.textContent ?? "", /Proxmox couldn't do it: timeout/));
});

it("asks before a rollback, and says why Proxmox failed", async () => {
	answer = { upid: "UPID:2", node: "pve", state: "failed", detail: "snapshot is locked" };
	await page.user.click(await page.screen.findByRole("button", { name: "Details of web" }));
	await click("[data-proxmox-rollback]");
	await page.screen.findByText("Everything that changed since this snapshot is lost.");
	assert.deepEqual(changes, []);
	await confirm("Roll back");
	await page.screen.findByText("Proxmox couldn't do it: snapshot is locked");
	assert.deepEqual(changes, [{ vmid: 101, guest: "web", change: { kind: "snapshot-rollback", snapshot: "clean" } }]);
});

it("offers what fits the guest: no pause for a container, nothing for a template", async () => {
	await page.user.click(await page.screen.findByRole("button", { name: "Details of dns" }));
	await waitFor(() => assert.ok(row(201)?.querySelector("[data-proxmox-power=reboot]")));
	assert.equal(row(201)?.querySelector("[data-proxmox-power=pause]"), null);
	assert.equal(row(900)?.querySelector("[data-proxmox-power]"), null);
});

it("finds guests by status, name and tag", async () => {
	await page.screen.findByText("web");
	assert.equal(rows(), 4);
	await click("[data-proxmox-filter=stopped]");
	await waitFor(() => assert.equal(rows(), 1, "the stopped guest, and no template"));
	await click("[data-proxmox-filter=all]");
	await page.user.type(page.screen.getByLabelText("Search by name, ID, node or tag"), "prod 101");
	await waitFor(() => assert.equal(rows(), 1));
	assert.ok(row(101));
});

it("gives a viewer the dashboard without a button that changes anything", async () => {
	page.behavior.setTicks(cluster, ["read"]);
	await page.user.click(await page.screen.findByRole("button", { name: "Details of web" }));
	await waitFor(() => assert.ok(document.querySelector("[data-proxmox-snapshot=clean]")));
	const changing =
		"[data-proxmox-power], [data-proxmox-rollback], [data-proxmox-delete-snapshot], [data-proxmox-take-snapshot]";
	await waitFor(() => assert.equal(document.querySelector(changing), null));
});

it("keeps the last reading on screen when Proxmox can't be reached", async () => {
	await page.screen.findByText("web");
	show({ kind: "failed", problem: "unreachable", detail: "connect ECONNREFUSED", at: NOW }, OVERVIEW);
	await page.screen.findByText("Proxmox can't be reached");
	assert.equal(rows(), 4);
});

it("shows a new certificate, and sends its fingerprint only once a person trusts it", async () => {
	show({ kind: "unconfigured" }, null);
	const fill = async (label: string, text: string) => page.user.type(await page.screen.findByLabelText(label), text);
	await fill("Address", "pve.lan");
	await fill("Token ID", "pi@pve!roam");
	await fill("Token secret", "a-token-secret");
	await click("[data-proxmox-connect]");
	await page.screen.findByText("AB:CD");
	assert.deepEqual(
		connects.map(({ fingerprint }) => fingerprint),
		[""],
	);
	await page.user.click(page.screen.getByRole("button", { name: "Trust and connect" }));
	await waitFor(() => assert.equal(connects[1]?.fingerprint, "AB:CD"));
});

it("charts what Proxmox recorded, and reads a time by keyboard", async () => {
	await page.user.click(await page.screen.findByRole("button", { name: "Details of web" }));
	const cpu = await page.screen.findByRole("slider", { name: "CPU" });
	assert.match(cpu.getAttribute("aria-valuetext") ?? "", /^75%/, "the newest reading at rest");
	assert.equal(page.screen.queryByRole("slider", { name: "Memory" }), null, "no chart of what isn't recorded");
	cpu.focus();
	await page.user.keyboard("{ArrowLeft}{ArrowLeft}");
	await waitFor(() => assert.match(cpu.getAttribute("aria-valuetext") ?? "", /^25%/));
	assert.match(page.screen.getByRole("slider", { name: "Network" }).getAttribute("aria-valuetext") ?? "", /^2 KiB\/s/);
	await click("[data-proxmox-timeframe=week]");
	await page.screen.findByText("Proxmox has recorded nothing here yet.");
});

it("lists a guest's backups and makes one once confirmed", async () => {
	await page.user.click(await page.screen.findByRole("button", { name: "Details of web" }));
	await page.screen.findByText("nas · 2 KiB · before the upgrade");
	await click("[data-proxmox-backup-now=nas]");
	await page.screen.findByText("Back up web now?");
	assert.deepEqual(changes, []);
	await confirm("Back up now");
	await waitFor(() =>
		assert.deepEqual(changes, [
			{
				...{ vmid: 101, guest: "web" },
				change: { kind: "backup", storage: "nas", mode: "snapshot", compress: "zstd", notes: "" },
			},
		]),
	);
});

it("tests the saved connection, and says what the token may do", async () => {
	connectTo("https://pve:8006");
	page.render(<Settings />);
	await click("[data-proxmox-test]");
	await page.screen.findByText(
		"Connected to Proxmox VE 9.3.1 in 12 ms. The token may read and start and stop guests.",
	);
	connectTo("");
	await waitFor(() => assert.ok(page.screen.queryByText(/Connected to Proxmox VE/) === null));
});
