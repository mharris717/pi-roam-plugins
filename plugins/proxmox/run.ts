// Does what an agent asks of Proxmox: a named workflow, or a raw call. Rows come back short, with only what an agent
// uses, and long answers are cut with a note: an agent pays for every line it reads.
import { type Context, type JsonValue, sleep } from "@earendil-works/pi-roam/v1";
import {
	ChangeRefused,
	checkName,
	findGuest,
	guestPath,
	makeChange,
	number,
	type Row,
	readBackups,
	readOverview,
	readSnapshots,
	readTask,
	rows,
	seconds,
	settled,
	text,
} from "./cluster.ts";
import type { Act, GuestRow } from "./contract.ts";
import { isRecord, type PveClient, PveError } from "./pve.ts";
import { BadCall, checkFields, type Fields, isParams, rawRequest, slotOf, workflowOf } from "./workflows.ts";

const POLL_MS = 1_000;
/** The longest answer handed to an agent, as JSON, and the longest text in it. */
const ANSWER_MAX = 60_000;
const OUTPUT_MAX = 20_000;

/** Whether `act` changes anything or pries: what an agent needs a person for. Throws `BadCall` for one never made. */
export function asksFor(act: Act): boolean {
	if (act.kind === "workflow") return workflowOf(act.workflow).changes;
	const { rule, why } = rawRequest(act.method, act.path);
	if (rule === "refused") throw new BadCall(why);
	return rule === "ask";
}

/** Does `act`. A guest it is about must be of the workflow's type and, where `expected` is given, still have that name. */
export async function perform(
	pve: PveClient,
	act: Act,
	expected: string | undefined,
	context: Context,
): Promise<JsonValue> {
	if (act.kind === "request") {
		asksFor(act);
		if (!isParams(act.params)) throw new BadCall("`params` takes strings, numbers, booleans and lists of them.");
		const answer = await pve.call(act.method, rawRequest(act.method, act.path).path, act.params);
		return bounded(await outcome(pve, answer, context));
	}
	const name = act.workflow;
	const workflow = workflowOf(name);
	const fields = checkFields(name, act.fields);
	const guest = workflow.guest === undefined ? undefined : await findGuest(pve, Number(fields.vmid));
	if (guest !== undefined) {
		if (workflow.guest !== "guest" && workflow.guest !== guest.type)
			throw new BadCall(
				`${guest.vmid} (${guest.name}) is a ${guest.type === "lxc" ? "container: use an lxc" : "virtual machine: use a vm"} workflow.`,
			);
		if (expected !== undefined) checkName(guest, expected);
		if (workflow.change !== undefined)
			return makeChange(pve, { vmid: guest.vmid, guest: guest.name, change: workflow.change(fields) }, context);
	}
	// A guest about to be replaced must be the one a person read, too.
	if (guest === undefined && expected !== undefined) checkName(await findGuest(pve, Number(fields.vmid)), expected);
	const own = OWN[name];
	if (own !== undefined) return bounded(await own({ pve, fields, guest: guest ?? NOBODY, context }));
	if (workflow.call === undefined) throw new Error(`proxmox: workflow ${name} does nothing`);
	const { method, path, params } = workflow.call(fields, guest === undefined ? "" : guestPath(guest));
	const answer = await pve.call(method, path, params);
	if (workflow.category === "metrics") return bounded(series(answer, fields.metrics));
	return bounded(workflow.changes ? await outcome(pve, answer, context) : unwrapped(answer));
}

type Doing = {
	readonly pve: PveClient;
	readonly fields: Fields;
	/** The guest it is about; `NOBODY` for a workflow about none, which never reads it. */
	readonly guest: GuestRow;
	readonly context: Context;
};

const NOBODY: GuestRow = {
	...{ vmid: 0, type: "qemu", name: "", node: "", status: "unknown", template: false, tags: [], lock: null },
	...{ cpu: null, cpus: null, memory: null, maxMemory: null, maxDisk: null, uptime: null },
};

const inspect = async ({ pve, guest }: Doing) => {
	const [status, config] = await Promise.all([
		pve.get(`${guestPath(guest)}/status/current`),
		pve.get(`${guestPath(guest)}/config`),
	]);
	return { node: guest.node, status: brief(status), config };
};
const status = async ({ pve, guest }: Doing) => ({
	node: guest.node,
	...brief(await pve.get(`${guestPath(guest)}/status/current`)),
});
const snapshots = ({ pve, guest }: Doing) => readSnapshots(pve, guest.vmid);

/** The workflows that take more than one call, or whose answer is shaped. */
const OWN: Readonly<Record<string, (doing: Doing) => Promise<unknown>>> = {
	"guest.list": async ({ pve, fields }) => {
		const { guests } = await readOverview(pve, new Set());
		const search = String(fields.search ?? "").toLowerCase();
		return guests
			.filter(
				({ node, status, name, vmid, tags }) =>
					(fields.node === undefined || node === fields.node) &&
					(fields.status === undefined || status === fields.status) &&
					`${name} ${vmid} ${tags.join(" ")}`.toLowerCase().includes(search),
			)
			.map(({ vmid, type, name, node, status, template, tags, lock }) => ({
				...{ vmid, type, name, node, status },
				...(template ? { template } : {}),
				...(tags.length === 0 ? {} : { tags }),
				...(lock === null ? {} : { lock }),
			}));
	},
	"node.list": async ({ pve }) => (await readOverview(pve, new Set())).nodes,
	"node.log": async ({ pve, fields }) => {
		const path = `/nodes/${encodeURIComponent(String(fields.node))}/journal`;
		const lines = await pve.get(path, { lastentries: fields.lines ?? 100 });
		// The first and last lines are the journal's own bookmarks.
		return Array.isArray(lines) ? lines.filter((line) => !/^s=[0-9a-f]+;i=/.test(String(line))) : [];
	},
	"storage.list": async ({ pve, fields }) => {
		const { storages } = await readOverview(pve, new Set());
		// A shared storage is on every node that has it.
		return storages.filter(({ node, shared }) => fields.node === undefined || shared || node === fields.node);
	},
	"storage.content.list": async ({ pve, fields }) => {
		const path = `/nodes/${encodeURIComponent(String(fields.node))}/storage/${encodeURIComponent(String(fields.storage))}/content`;
		const found = rows(await pve.get(path, { content: fields.content }));
		return newest(found, "ctime", fields.limit).map(({ ctime, ...row }) => ({ ...row, createdAt: seconds(ctime) }));
	},
	"backup.list": async ({ pve, fields }) => {
		const { backups, storages } = await readBackups(pve, {
			...(fields.vmid === undefined ? {} : { vmid: Number(fields.vmid) }),
			...(fields.node === undefined ? {} : { node: String(fields.node) }),
			...(fields.storage === undefined ? {} : { storage: String(fields.storage) }),
		});
		return { storages, backups: backups.slice(0, limitOf(fields.limit)) };
	},
	"vm.status": status,
	"lxc.status": status,
	"vm.inspect": inspect,
	"lxc.inspect": inspect,
	"vm.snapshot.list": snapshots,
	"lxc.snapshot.list": snapshots,
	"vm.ip": async ({ pve, guest }) => {
		const found = await pve.get(`${guestPath(guest)}/agent/network-get-interfaces`);
		return rows(unwrapped(found)).map((each) => ({
			name: text(each.name),
			mac: text(each["hardware-address"]),
			addresses: rows(each["ip-addresses"]).map((ip) => `${text(ip["ip-address"])}/${text(ip.prefix)}`),
		}));
	},
	"lxc.ip": async ({ pve, guest }) =>
		rows(await pve.get(`${guestPath(guest)}/interfaces`)).map((each) => ({
			name: text(each.name),
			mac: text(each.hwaddr),
			addresses: [text(each.inet), text(each.inet6)].filter((address) => address !== ""),
		})),
	"vm.iso.attach": async (doing) => changeCd(doing, `${doing.fields.iso_volume},media=cdrom`),
	"vm.iso.detach": async (doing) => changeCd(doing, "none,media=cdrom"),
	"vm.wait_state": async ({ pve, fields, guest, context }) => {
		const until = Date.now() + waitOf(fields.seconds);
		for (;;) {
			const now = await pve.get(`${guestPath(guest)}/status/current`);
			const paused = isRecord(now) && now.status === "running" && now.qmpstatus === "paused";
			const status = paused ? "paused" : text(isRecord(now) ? now.status : "");
			if (status === fields.status || Date.now() >= until) return { reached: status === fields.status, status };
			await sleep(POLL_MS, context);
		}
	},
	"vm.agent.exec": async ({ pve, fields, guest, context }) => {
		const path = `${guestPath(guest)}/agent/exec`;
		const started = await pve.post(path, { command: commandOf(fields), "input-data": fields.input_data });
		const pid = isRecord(started) ? number(started.pid) : null;
		if (pid === null) throw new PveError("error", "The guest agent started no command");
		const until = Date.now() + waitOf(fields.seconds);
		for (;;) {
			const output = await outputOf(pve, guest, pid);
			if (output.exited || Date.now() >= until) return output;
			await sleep(POLL_MS, context);
		}
	},
	"vm.agent.exec_status": ({ pve, fields, guest }) => outputOf(pve, guest, Number(fields.pid)),
	"task.list": async ({ pve, fields }) => {
		const limit = limitOf(fields.limit);
		const found =
			fields.node === undefined
				? rows(await pve.get("/cluster/tasks"))
				: rows(
						await pve.get(`/nodes/${encodeURIComponent(String(fields.node))}/tasks`, {
							...{ limit, vmid: fields.vmid, source: "all" },
						}),
					);
		const wanted = found.filter((row) => fields.vmid === undefined || text(row.id) === String(fields.vmid));
		return newest(wanted, "starttime", limit).map(({ upid, node, type, id, user, starttime, endtime, status }) => ({
			...{ upid, node, type, id, user, startedAt: seconds(starttime) },
			...(endtime === undefined ? { running: true } : { endedAt: seconds(endtime), status }),
		}));
	},
	"task.status": ({ pve, fields }) => readTask(pve, String(fields.upid)),
	"task.wait": async ({ pve, fields, context }) => {
		await settled(pve, String(fields.upid), context, waitOf(fields.seconds));
		return readTask(pve, String(fields.upid));
	},
};

/** A guest's state without the parts that describe its emulator: nested tables and pressure figures. */
function brief(state: unknown): Row {
	return Object.fromEntries(
		Object.entries(isRecord(state) ? state : {}).filter(
			([name, value]) => typeof value !== "object" && !name.startsWith("pressure"),
		),
	);
}

/** Names every workflow with steps of its own, for the test that none does nothing. */
export const OWN_NAMES: readonly string[] = Object.keys(OWN);

/** Puts `medium` in the CD slot, never where a disk is: that would detach it. */
async function changeCd({ pve, fields, guest, context }: Doing, medium: string): Promise<unknown> {
	const slot = slotOf(fields);
	const config = await pve.get(`${guestPath(guest)}/config`);
	const now = text(isRecord(config) ? config[slot] : undefined);
	if (now !== "" && !now.includes("media=cdrom"))
		throw new ChangeRefused("slot", `${slot} of guest ${guest.vmid} holds a disk, not a CD drive`);
	return outcome(pve, await pve.post(`${guestPath(guest)}/config`, { [slot]: medium }), context);
}

/** The program and its arguments, one each. */
function commandOf({ command, command_args: args, shell }: Fields): string[] {
	const line = String(command);
	if (shell === undefined || shell === "none") return [line, ...(Array.isArray(args) ? args.map(String) : [])];
	if (args !== undefined) throw new BadCall("With a shell, `command` is the whole line: leave out command_args.");
	return shell === "posix"
		? ["/bin/sh", "-c", line]
		: ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", line];
}

async function outputOf(pve: PveClient, guest: GuestRow, pid: number) {
	const now = await pve.get(`${guestPath(guest)}/agent/exec-status`, { pid });
	const read = isRecord(now) ? now : {};
	const exited = read.exited === 1 || read.exited === true;
	return {
		pid,
		exited,
		exitcode: number(read.exitcode),
		stdout: clipped(text(read["out-data"])),
		stderr: clipped(text(read["err-data"])),
	};
}

/** What a change's answer came to: the end of its task, if it started one. */
async function outcome(pve: PveClient, answer: unknown, context: Context): Promise<unknown> {
	if (typeof answer === "string" && answer.startsWith("UPID:")) return settled(pve, answer, context);
	return unwrapped(answer) ?? { state: "done" };
}

/** The guest agent's answers come one level down. */
function unwrapped(answer: unknown): unknown {
	return isRecord(answer) && "result" in answer && Object.keys(answer).length === 1 ? answer.result : (answer ?? null);
}

/** Recorded figures with only the columns named in `wanted`, without the times Proxmox has nothing for. */
function series(answer: unknown, wanted: unknown): unknown {
	const names = Array.isArray(wanted) ? wanted.map(String) : undefined;
	const all = rows(answer);
	const known = [...new Set(all.flatMap(Object.keys))].filter((name) => name !== "time").sort();
	const unknown = names?.filter((name) => !known.includes(name)) ?? [];
	if (unknown.length > 0 && known.length > 0)
		throw new BadCall(`There is no metric ${unknown.join(", ")}. There are: ${known.join(", ")}.`);
	return all.flatMap((row) => {
		const kept = Object.entries(row).filter(
			([name]) => name !== "time" && (names === undefined || names.includes(name)),
		);
		return kept.length === 0 ? [] : [{ at: seconds(row.time), ...Object.fromEntries(kept) }];
	});
}

function newest(all: readonly Row[], by: string, limit: unknown): Row[] {
	return [...all].sort((a, b) => (number(b[by]) ?? 0) - (number(a[by]) ?? 0)).slice(0, limitOf(limit));
}

function limitOf(limit: unknown): number {
	return typeof limit === "number" ? limit : 50;
}

function waitOf(seconds: unknown): number {
	return (typeof seconds === "number" ? seconds : 20) * 1000;
}

function clipped(output: string): string {
	return output.length <= OUTPUT_MAX ? output : `${output.slice(0, OUTPUT_MAX)}\n[cut: ${output.length} characters]`;
}

/** `answer` when it is short enough, else as many of its rows as are, with how many there were. */
function bounded(answer: unknown): JsonValue {
	// Read from Proxmox's JSON or made of it: only undefined members differ, which JSON leaves out.
	const length = JSON.stringify(answer)?.length ?? 0;
	if (length <= ANSWER_MAX) return (answer ?? null) as JsonValue;
	if (!Array.isArray(answer)) return { cut: clipped(JSON.stringify(answer)), note: "Too long: only its start." };
	const kept: JsonValue[] = [];
	let size = 0;
	for (const each of answer) {
		size += JSON.stringify(each).length + 1;
		if (size > ANSWER_MAX) break;
		kept.push(each as JsonValue);
	}
	return { rows: kept, note: `Too long: the first ${kept.length} of ${answer.length}. Narrow what you ask for.` };
}
