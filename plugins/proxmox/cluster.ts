// What the plugin does with a Proxmox server: read its overview, its figures, a guest's snapshots and backups and a
// task, and make one change to one guest. Proxmox answers a change with a task at once, also one that fails a moment later, so a change waits
// for its task's end for a few seconds and says what came of it.
import { type Context, epochNow, epochOf, sleep } from "@earendil-works/pi-roam/v1";
import type {
	BackupRow,
	Backups,
	Change,
	ChangeResult,
	ConnectionTest,
	GuestRow,
	GuestStatus,
	MetricPoint,
	NodeRow,
	Overview,
	PowerAction,
	SnapshotRow,
	StorageRow,
	TaskReport,
	TaskRow,
	Timeframe,
	TokenMay,
} from "./contract.ts";
import { isRecord, type PveClient, PveError } from "./pve.ts";

/** How long a change waits for its task before it answers `running`. */
const SETTLE_MS = 8_000;
const SETTLE_POLL_MS = 400;
/** The tasks and log lines kept: the newest. */
const TASKS_SHOWN = 25;
const LOG_LINES = 200;
/** How many lines of a log are asked for at a time. */
const LOG_PAGE = 5_000;

/** How long a look that the rest can do without may take: a stuck guest's node answers for it late, or never. */
const GLANCE_MS = 4_000;

/** What a guest's type takes; Proxmox has no reset or pause for containers. */
export const POWER_ACTIONS: Readonly<Record<GuestRow["type"], readonly PowerAction[]>> = {
	qemu: ["start", "shutdown", "reboot", "stop", "reset", "pause", "resume"],
	lxc: ["start", "shutdown", "reboot", "stop"],
};

/** A change this plugin refuses itself, before anything reaches Proxmox. */
export class ChangeRefused extends Error {
	readonly reason: "gone" | "renamed" | "template" | "unsupported" | "slot";

	constructor(reason: ChangeRefused["reason"], text: string) {
		super(text);
		this.name = "ChangeRefused";
		this.reason = reason;
	}
}

/**
 * The whole overview, in four requests and one more for each guest in `fresh`: Proxmox's list of guests is about ten
 * seconds old, so a guest just changed is asked for its state now. `silent` hears of each one that didn't answer: ask it
 * no more for a while, for Proxmox has three workers for such questions, and each stays busy with a stuck guest.
 */
export async function readOverview(
	pve: PveClient,
	fresh: ReadonlySet<number>,
	silent: (vmid: number) => void = () => {},
): Promise<Overview> {
	const [version, cluster, resources, tasks] = await Promise.all([
		pve.get("/version"),
		// Needs Sys.Audit on `/`, which a token limited to a pool lacks, and a free worker: the rest still reads.
		glance(pve, "/cluster/status"),
		pve.get("/cluster/resources"),
		glance(pve, "/cluster/tasks"),
	]);
	const named = rows(cluster).find((row) => row.type === "cluster");
	const all = rows(resources);
	const guests = await Promise.all(
		all
			.flatMap(guestRow)
			.map(async (guest) => withName(pve, fresh.has(guest.vmid) ? await guestNow(pve, guest, silent) : guest)),
	);
	return {
		cluster: text(named?.name),
		quorate: named === undefined ? null : flag(named.quorate),
		version: text(isRecord(version) ? version.version : undefined),
		nodes: all
			.filter((row) => row.type === "node")
			.map(nodeRow)
			.sort(byName),
		guests: guests.sort((a, b) => a.vmid - b.vmid),
		storages: storageRows(all),
		tasks: rows(tasks).map(taskRow).sort(newestFirst).slice(0, TASKS_SHOWN),
		readAt: epochNow(),
	};
}

/** `guest` with its state and load as its node reports them now; as it was listed when the node doesn't answer. */
async function guestNow(pve: PveClient, guest: GuestRow, silent: (vmid: number) => void): Promise<GuestRow> {
	const now = await glance(pve, `${guestPath(guest)}/status/current`, () => silent(guest.vmid));
	if (!isRecord(now)) return guest;
	// A paused virtual machine is `running` with a paused `qmpstatus`.
	const status = now.status === "running" && now.qmpstatus === "paused" ? "paused" : now.status;
	const [read] = guestRow({
		...now,
		status,
		type: guest.type,
		vmid: guest.vmid,
		node: guest.node,
		name: guest.name,
		tags: guest.tags.join(";"),
		template: guest.template,
		maxcpu: now.cpus,
	});
	return read ?? guest;
}

/** `guest` with its name: for some seconds after a guest is made, only its configuration has it. Its number if none has. */
async function withName(pve: PveClient, guest: GuestRow): Promise<GuestRow> {
	if (guest.name !== "") return guest;
	const config = await glance(pve, `${guestPath(guest)}/config`);
	const kept = isRecord(config) ? text(config[guest.type === "qemu" ? "name" : "hostname"]) : "";
	return { ...guest, name: kept || String(guest.vmid) };
}

/** Refuses a guest that isn't called `expected` any more; one a person read by its number had no name yet. */
export function checkName({ vmid, name }: GuestRow, expected: string): void {
	if (name !== expected && expected !== String(vmid))
		throw new ChangeRefused("renamed", `Guest ${vmid} is now called ${name}, not ${expected}`);
}

/** Guest `vmid`'s snapshots, oldest first. */
export async function readSnapshots(pve: PveClient, vmid: number): Promise<SnapshotRow[]> {
	const guest = await findGuest(pve, vmid);
	const all = rows(await pve.get(`${guestPath(guest)}/snapshot`));
	// Proxmox lists the present state as a snapshot named `current`; its parent is the one it descends from.
	const parent = text(all.find((row) => row.name === "current")?.parent);
	return all
		.filter((row) => row.name !== "current")
		.map((row) => ({
			name: text(row.name),
			description: text(row.description).trim(),
			parent: text(row.parent),
			createdAt: seconds(row.snaptime),
			memory: flag(row.vmstate),
			current: text(row.name) === parent,
		}))
		.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

/** A task's state and the last lines of its log. */
export async function readTask(pve: PveClient, upid: string): Promise<TaskReport> {
	const path = taskPath(upid);
	const result = taskState(await pve.get(`${path}/status`));
	// Proxmox reads a log from its start only, so a long one is read page by page to its end.
	let end: string[] = [];
	for (let start = 0; ; start += LOG_PAGE) {
		const page = rows(await pve.get(`${path}/log`, { start, limit: LOG_PAGE }));
		const lines = page.map((row) => text(row.t)).filter((line) => line !== "no content");
		end = [...end, ...lines].slice(-LOG_LINES);
		if (page.length < LOG_PAGE) return { ...result, log: end };
	}
}

/** Makes `change` to guest `vmid`, still called `expected`, and says what came of it. */
export async function makeChange(
	pve: PveClient,
	{ vmid, guest: expected, change }: { readonly vmid: number; readonly guest: string; readonly change: Change },
	context: Context,
): Promise<ChangeResult> {
	const guest = await findGuest(pve, vmid);
	checkName(guest, expected);
	const answer = await start(pve, guest, change);
	if (typeof answer !== "string" || !answer.startsWith("UPID:"))
		throw new PveError("error", "Proxmox started no task for this change");
	return settled(pve, answer, context);
}

function start(pve: PveClient, guest: GuestRow, change: Change): Promise<unknown> {
	const path = guestPath(guest);
	if (change.kind === "power") {
		if (guest.template) throw new ChangeRefused("template", `Guest ${guest.vmid} is a template and can't run`);
		if (!POWER_ACTIONS[guest.type].includes(change.action))
			throw new ChangeRefused("unsupported", `Containers can't be asked to ${change.action}`);
		return pve.post(`${path}/status/${change.action === "pause" ? "suspend" : change.action}`);
	}
	if (change.kind === "backup")
		return pve.post(`/nodes/${encodeURIComponent(guest.node)}/vzdump`, {
			vmid: guest.vmid,
			storage: change.storage,
			mode: change.mode,
			compress: change.compress,
			// Proxmox reads `\\` and `\\n` in a note, and fills in `{{guestname}}` and the like.
			...(change.notes === ""
				? {}
				: { "notes-template": change.notes.replaceAll("\\", "\\\\").replaceAll("\n", "\\n") }),
		});
	const snapshot = `${path}/snapshot`;
	const named = `${snapshot}/${encodeURIComponent(change.snapshot)}`;
	switch (change.kind) {
		case "snapshot-create":
			return pve.post(snapshot, {
				snapname: change.snapshot,
				...(change.description === "" ? {} : { description: change.description }),
				// Only a running machine has memory to keep; Proxmox refuses the field for a container.
				...(change.memory && guest.type === "qemu" && guest.status !== "stopped" ? { vmstate: true } : {}),
			});
		case "snapshot-rollback":
			return pve.post(`${named}/rollback`);
		case "snapshot-delete":
			return pve.delete(named);
	}
}

/** The backups the token may see, newest first, and the storages that take new ones; of one guest, node or storage. */
export async function readBackups(
	pve: PveClient,
	only: { readonly vmid?: number; readonly node?: string; readonly storage?: string },
): Promise<Backups> {
	const places = new Map<string, { readonly node: string; readonly storage: string }>();
	for (const row of rows(await pve.get("/cluster/resources", { type: "storage" }))) {
		const [node, storage] = [text(row.node), text(row.storage)];
		if (row.status !== "available" || !text(row.content).split(",").includes("backup")) continue;
		if ((only.node !== undefined && only.node !== node) || (only.storage !== undefined && only.storage !== storage))
			continue;
		// Every node lists a shared storage's content the same.
		const key = flag(row.shared) ? storage : `${node}/${storage}`;
		if (!places.has(key)) places.set(key, { node, storage });
	}
	const lists = await Promise.all(
		[...places.values()].map(async ({ node, storage }) => {
			const path = `/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(storage)}/content`;
			const found = rows(await optional(pve.get(path, { content: "backup", vmid: only.vmid })));
			return found.map(
				(row): BackupRow => ({
					volid: text(row.volid),
					storage,
					node,
					vmid: number(row.vmid),
					createdAt: seconds(row.ctime),
					size: number(row.size),
					notes: text(row.notes),
					protected: flag(row.protected),
				}),
			);
		}),
	);
	return {
		backups: lists.flat().sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
		storages: [...new Set([...places.values()].map(({ storage }) => storage))].sort(),
	};
}

/** The recorded figures of guest `vmid`, or of node `node`. */
export async function readMetrics(
	pve: PveClient,
	{ node, vmid, timeframe }: { readonly node: string; readonly vmid: number | null; readonly timeframe: Timeframe },
): Promise<MetricPoint[]> {
	const at = vmid === null ? `/nodes/${encodeURIComponent(node)}` : guestPath(await findGuest(pve, vmid));
	return rows(await pve.get(`${at}/rrddata`, { timeframe, cf: "AVERAGE" })).flatMap((row) => {
		const time = seconds(row.time);
		if (time === null) return [];
		return {
			at: time,
			cpu: number(row.cpu),
			memory: number(row.mem ?? row.memused),
			maxMemory: number(row.maxmem ?? row.memtotal),
			netIn: number(row.netin),
			netOut: number(row.netout),
			diskRead: number(row.diskread),
			diskWrite: number(row.diskwrite),
		};
	});
}

/** What the token may do somewhere in the cluster. */
export async function readTokenMay(pve: PveClient): Promise<TokenMay> {
	const granted = await optional(pve.get("/access/permissions"));
	const may = new Set(
		Object.values(isRecord(granted) ? granted : {}).flatMap((held) => (isRecord(held) ? Object.keys(held) : [])),
	);
	return {
		read: may.has("VM.Audit") || may.has("Sys.Audit"),
		power: may.has("VM.PowerMgmt"),
		snapshot: may.has("VM.Snapshot"),
		backup: may.has("VM.Backup"),
		// Proxmox 9 has its own privilege for commands; 8 has them under VM.Monitor.
		commands: may.has("VM.GuestAgent.Unrestricted") || may.has("VM.Monitor"),
	};
}

/** The server's version, how long it took to answer, and what the token may do. */
export async function tryConnection(pve: PveClient): Promise<ConnectionTest> {
	const began = performance.now();
	const version = await pve.get("/version");
	const milliseconds = Math.round(performance.now() - began);
	return {
		version: text(isRecord(version) ? version.version : undefined),
		milliseconds,
		may: await readTokenMay(pve),
	};
}

/** Waits a few seconds for task `upid` to end. The change was already made: a failed look at it is not its failure. */
export async function settled(pve: PveClient, upid: string, context: Context, wait = SETTLE_MS): Promise<ChangeResult> {
	const node = nodeOf(upid);
	const until = Date.now() + wait;
	while (Date.now() < until) {
		const status = await glance(pve, `${taskPath(upid)}/status`);
		if (status !== undefined) {
			const result = taskState(status);
			if (result.state !== "running") return { node, upid, ...result };
		}
		await sleep(SETTLE_POLL_MS, context);
	}
	return { node, upid, state: "running", detail: "" };
}

/** Guest `vmid` as Proxmox has it now, wherever it runs. */
export async function findGuest(pve: PveClient, vmid: number): Promise<GuestRow> {
	const found = rows(await pve.get("/cluster/resources", { type: "vm" }))
		.flatMap(guestRow)
		.find((guest) => guest.vmid === vmid);
	if (found === undefined) throw new ChangeRefused("gone", `There is no guest ${vmid} the token may see`);
	return withName(pve, found);
}

function taskState(value: unknown): { state: ChangeResult["state"]; detail: string } {
	const status = isRecord(value) ? value : {};
	if (status.status !== "stopped") return { state: "running", detail: "" };
	const exit = text(status.exitstatus);
	// A task that ends with warnings did its work.
	return isSuccess(exit) ? { state: "done", detail: exit === "OK" ? "" : exit } : { state: "failed", detail: exit };
}

/** Whether a task's end says it did its work. */
export function isSuccess(status: string): boolean {
	return status === "OK" || status.startsWith("WARNINGS:");
}

export function guestPath({ node, type, vmid }: GuestRow): string {
	return `/nodes/${encodeURIComponent(node)}/${type}/${vmid}`;
}

function taskPath(upid: string): string {
	return `/nodes/${encodeURIComponent(nodeOf(upid))}/tasks/${encodeURIComponent(upid)}`;
}

/** The node a task ran on: the second field of its identifier. */
function nodeOf(upid: string): string {
	return upid.split(":")[1] ?? "";
}

/** `call`'s answer, or undefined when the token may not make it or Proxmox refuses it; a lost server still throws. */
export async function optional(call: Promise<unknown>): Promise<unknown> {
	try {
		return await call;
	} catch (error) {
		if (error instanceof PveError && (error.problem === "forbidden" || error.problem === "error")) return undefined;
		throw error;
	}
}

/** What `path` says, or undefined when it can't be read or takes too long (`late`): one stuck guest is not a lost server. */
async function glance(pve: PveClient, path: string, late: () => void = () => {}): Promise<unknown> {
	try {
		return await optional(pve.get(path, {}, GLANCE_MS));
	} catch (error) {
		if (!(error instanceof PveError && error.problem === "unreachable")) throw error;
		late();
		return undefined;
	}
}

export type Row = Readonly<Record<string, unknown>>;

export function rows(value: unknown): Row[] {
	return Array.isArray(value) ? value.filter(isRecord) : [];
}

function nodeRow(row: Row): NodeRow {
	const online = row.status === "online";
	const figure = (value: unknown) => (online ? number(value) : null);
	return {
		name: text(row.node),
		online,
		cpu: figure(row.cpu),
		cpus: figure(row.maxcpu),
		memory: figure(row.mem),
		maxMemory: figure(row.maxmem),
		disk: figure(row.disk),
		maxDisk: figure(row.maxdisk),
		uptime: figure(row.uptime),
	};
}

function guestRow(row: Row): GuestRow[] {
	const vmid = number(row.vmid);
	if ((row.type !== "qemu" && row.type !== "lxc") || vmid === null) return [];
	const status = guestStatus(row.status);
	const live = status === "running" || status === "paused";
	return [
		{
			vmid,
			type: row.type,
			name: text(row.name),
			node: text(row.node),
			status,
			template: flag(row.template),
			tags: text(row.tags)
				.split(/[;,\s]+/)
				.filter((tag) => tag !== ""),
			lock: text(row.lock) || null,
			cpu: live ? number(row.cpu) : null,
			cpus: number(row.maxcpu),
			memory: live ? number(row.mem) : null,
			maxMemory: number(row.maxmem),
			maxDisk: number(row.maxdisk),
			uptime: live ? number(row.uptime) : null,
		},
	];
}

function guestStatus(status: unknown): GuestStatus {
	switch (status) {
		case "running":
		case "stopped":
			return status;
		case "paused":
		case "suspended":
		case "prelaunch":
			return "paused";
		default:
			return "unknown";
	}
}

/** Each storage once per node, a shared one once: Proxmox lists it for every node that has it. */
function storageRows(all: readonly Row[]): StorageRow[] {
	const shown = new Map<string, StorageRow>();
	for (const row of all) {
		if (row.type !== "storage") continue;
		const shared = flag(row.shared);
		const storage: StorageRow = {
			name: text(row.storage),
			node: shared ? "" : text(row.node),
			type: text(row.plugintype),
			shared,
			available: row.status === "available",
			used: number(row.disk),
			total: number(row.maxdisk),
		};
		const key = `${storage.node}/${storage.name}`;
		// A shared storage one node can't reach is still there on the others.
		if (!shown.has(key) || (storage.available && shown.get(key)?.available === false)) shown.set(key, storage);
	}
	return [...shown.values()].sort((a, b) => a.node.localeCompare(b.node) || byName(a, b));
}

function taskRow(row: Row): TaskRow {
	const ended = seconds(row.endtime);
	return {
		upid: text(row.upid),
		node: text(row.node),
		type: text(row.type),
		target: text(row.id),
		user: text(row.user),
		startedAt: seconds(row.starttime) ?? epochOf(0),
		endedAt: ended,
		status: ended === null ? null : text(row.status),
	};
}

function newestFirst(a: TaskRow, b: TaskRow): number {
	// What still runs comes first.
	return Number(b.endedAt === null) - Number(a.endedAt === null) || b.startedAt - a.startedAt;
}

function byName(a: { readonly name: string }, b: { readonly name: string }): number {
	return a.name.localeCompare(b.name);
}

export function text(value: unknown): string {
	return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** A finite number, also of one Proxmox wrote as text. */
export function number(value: unknown): number | null {
	const read = typeof value === "string" && value !== "" ? Number(value) : value;
	return typeof read === "number" && Number.isFinite(read) ? read : null;
}

/** Proxmox's booleans are 0 and 1. */
function flag(value: unknown): boolean {
	return value === 1 || value === "1" || value === true;
}

export function seconds(value: unknown) {
	const read = number(value);
	return read === null ? null : epochOf(read * 1000);
}
