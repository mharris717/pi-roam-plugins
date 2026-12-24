// The named workflows agents use Proxmox through: what each needs, whether it changes anything, and the API call it
// comes to. One table serves three readers: the worker (what `capabilities` and `workflow_help` say, and which calls
// ask a person), the approval (its words) and the server (what is sent). Containers have the same set as virtual
// machines wherever Proxmox does.
import type { Change, GuestType, PowerAction } from "./contract.ts";

/** A snapshot's name, as Proxmox takes it: a letter, then letters, digits, `_` and `-`; 2 to 40 characters. */
export const SNAPSHOT_NAME = "^[A-Za-z][A-Za-z0-9_-]{1,39}$";

export type Fields = Readonly<Record<string, unknown>>;
export type Category = "cluster" | "node" | "storage" | "backup" | "vm" | "guest-agent" | "lxc" | "task" | "metrics";

/** One call of the Proxmox API; `params` are a query for a GET or DELETE and a form otherwise. */
export type Call = {
	readonly method: "GET" | "POST" | "PUT" | "DELETE";
	readonly path: string;
	readonly params?: Fields;
};

export type Workflow = {
	readonly category: Category;
	readonly summary: string;
	/** What it does as an order, for the approval: `Reboot` (a guest or a place follows). */
	readonly order?: string;
	/** What is lost or interrupted; its presence marks a destructive workflow. */
	readonly risk?: string;
	/** `order` and `risk` as the approval says them, where they depend on the fields. */
	readonly asked?: (fields: Fields) => { readonly order: string; readonly risk: string };
	readonly guidance?: string;
	readonly required: readonly FieldName[];
	readonly optional?: readonly FieldName[];
	/** The guest type `vmid` must be; `guest` for either; absent when `vmid` names no existing guest. */
	readonly guest?: GuestType | "guest";
	readonly changes: boolean;
	/** A change the dashboard makes too. */
	readonly change?: (fields: Fields) => Change;
	/** The one call it comes to, below `at`, the guest's own path. Neither: the server has steps of its own for it. */
	readonly call?: (fields: Fields, at: string) => Call;
};

type FieldSpec = {
	readonly type: "integer" | "string" | "boolean" | "strings" | "map";
	readonly about: string;
	readonly min?: number;
	readonly max?: number;
	readonly pattern?: RegExp;
	readonly options?: readonly string[];
};

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const VOLUME = /^[A-Za-z0-9][\w.-]*:[^\s?#,]+$/;
const vmid = { type: "integer", min: 100, max: 999_999_999 } as const;

const FIELDS = {
	vmid: { ...vmid, about: "The guest's number" },
	newid: { ...vmid, about: "The new guest's number" },
	node: { type: "string", pattern: NAME, about: "A node's name" },
	target_node: { type: "string", pattern: NAME, about: "The node it goes to" },
	storage: { type: "string", pattern: NAME, about: "A storage's name" },
	target_storage: { type: "string", pattern: NAME, about: "The storage its disks go to" },
	storage_type: { type: "string", pattern: NAME, about: "dir, nfs, cifs, zfspool, lvmthin, pbs, ..." },
	upid: { type: "string", pattern: /^UPID:[A-Za-z0-9@!:._-]{5,395}$/, about: "A task's identifier" },
	snapshot_name: {
		type: "string",
		pattern: new RegExp(SNAPSHOT_NAME),
		about: "Letter first; letters, digits, _ and -",
	},
	name: { type: "string", pattern: /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/, about: "The guest's name" },
	description: { type: "string", max: 500, about: "A note kept with it" },
	memory: { type: "boolean", about: "Also keep a running virtual machine's memory" },
	memory_mb: { type: "integer", min: 16, max: 16_777_216, about: "Memory in MiB" },
	cores: { type: "integer", min: 1, max: 8192, about: "CPU cores" },
	ostype: { type: "string", pattern: NAME, about: "Proxmox's OS type, such as l26 or win11" },
	net0: { type: "string", max: 500, about: "Such as virtio,bridge=vmbr0 or name=eth0,bridge=vmbr0,ip=dhcp" },
	ostemplate: { type: "string", pattern: VOLUME, about: "A template volume, such as local:vztmpl/debian.tar.zst" },
	rootfs: { type: "string", max: 200, about: "Such as local-lvm:8 for 8 GiB" },
	ssh_public_keys: { type: "string", max: 10_000, about: "Public keys for root, one per line" },
	unprivileged: { type: "boolean", about: "Unprivileged container (the default)" },
	config: { type: "map", about: "More Proxmox fields by their own names, such as scsi0, agent or features" },
	online: { type: "boolean", about: "Migrate while it runs" },
	with_local_disks: { type: "boolean", about: "Take local disks along" },
	force: { type: "boolean", about: "Pull the plug instead: unsaved data is lost" },
	full: { type: "boolean", about: "A full copy instead of a linked clone" },
	disk: {
		type: "string",
		pattern: /^(?:scsi|virtio|sata|ide|efidisk|tpmstate|unused|mp|rootfs)\d*$/,
		about: "Such as scsi0 or rootfs",
	},
	size: { type: "string", pattern: /^\+?\d+(?:\.\d+)?[KMGT]?$/, about: "+10G to grow by, 40G to grow to" },
	slot: { type: "string", pattern: /^(?:ide|sata|scsi)\d+$/, about: "The CD slot; ide2 when left out" },
	iso_volume: { type: "string", pattern: VOLUME, about: "Such as local:iso/debian.iso" },
	command: { type: "string", max: 4000, about: "The program, or the whole line with a shell" },
	command_args: { type: "strings", about: "Its arguments, one each; not with a shell" },
	shell: {
		type: "string",
		options: ["none", "posix", "powershell"],
		about: "Runs `command` through sh or PowerShell",
	},
	input_data: { type: "string", max: 60_000, about: "Text for its standard input" },
	pid: { type: "integer", min: 1, about: "The `pid` vm.agent.exec answered with" },
	seconds: { type: "integer", min: 1, max: 50, about: "How long to wait; 20 when left out" },
	status: { type: "string", options: ["running", "paused", "stopped"], about: "The state to wait for, or to list" },
	search: { type: "string", max: 100, about: "Part of a name, tag or number" },
	lines: { type: "integer", min: 1, max: 1000, about: "How many lines, the newest; 100 when left out" },
	limit: { type: "integer", min: 1, max: 500, about: "How many, the newest first; 50 when left out" },
	content: {
		type: "string",
		options: ["iso", "vztmpl", "import", "backup", "images", "rootdir", "snippets"],
		about: "Only this content",
	},
	download_url: { type: "string", max: 2000, pattern: /^https?:\/\/\S+$/, about: "A public http(s) address" },
	filename: { type: "string", pattern: /^[\w.+-]{1,200}$/, about: "The file name to keep it under" },
	checksum: { type: "string", pattern: /^[0-9a-fA-F]{32,128}$/, about: "The checksum to verify" },
	checksum_algorithm: {
		type: "string",
		options: ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"],
		about: "Of `checksum`",
	},
	mode: { type: "string", options: ["snapshot", "suspend", "stop"], about: "snapshot (the default) keeps it running" },
	compress: { type: "string", options: ["0", "gzip", "lzo", "zstd"], about: "zstd when left out" },
	backup_volid: { type: "string", pattern: VOLUME, about: "A `volid` of backup.list" },
	overwrite: { type: "boolean", about: "Replace the guest that has this number now" },
	timeframe: { type: "string", options: ["hour", "day", "week", "month", "year"], about: "hour when left out" },
	cf: { type: "string", options: ["AVERAGE", "MAX"], about: "AVERAGE when left out" },
	metrics: { type: "strings", about: "Only these columns, such as cpu, mem, netin" },
} as const satisfies Readonly<Record<string, FieldSpec>>;

export type FieldName = keyof typeof FIELDS;

const seg = (value: unknown) => encodeURIComponent(String(value));
const nodeAt = (fields: Fields) => `/nodes/${seg(fields.node)}`;
const storageAt = (fields: Fields) => `${nodeAt(fields)}/storage/${seg(fields.storage)}`;
/** The CD slot meant. */
export const slotOf = (fields: Fields) => String(fields.slot ?? "ide2");

/** A power workflow of one guest type. */
function power(
	action: PowerAction,
	summary: string,
	order: string,
	risk?: string,
): Omit<Workflow, "category" | "guest"> {
	return {
		summary,
		order,
		...(risk === undefined ? {} : { risk }),
		required: ["vmid"],
		changes: true,
		change: () => ({ kind: "power", action }),
	};
}

/** What virtual machines and containers share, named for one of them. */
function shared(type: GuestType): Record<string, Workflow> {
	const what = type === "qemu" ? "virtual machine" : "container";
	const of = { category: type === "qemu" ? "vm" : "lxc", guest: type } as const;
	const prefix = of.category;
	const list: Record<string, Omit<Workflow, "category" | "guest">> = {
		status: { summary: `A ${what}'s state and load now.`, required: ["vmid"], changes: false },
		inspect: { summary: `A ${what}'s state and configuration.`, required: ["vmid"], changes: false },
		ip: {
			summary: `A ${what}'s network addresses${type === "qemu" ? ", from its guest agent" : ""}.`,
			required: ["vmid"],
			changes: false,
		},
		start: power("start", `Start a ${what}.`, "Start"),
		shutdown: power("shutdown", `Shut a ${what} down cleanly.`, "Shut down", "It stops serving until started again."),
		restart: power("reboot", `Reboot a ${what} cleanly.`, "Reboot", "It is away while it restarts."),
		stop: {
			summary: `Stop a ${what}: cleanly, or at once with \`force\`.`,
			order: "Stop",
			risk: "With `force`, like pulling the plug: unsaved data is lost.",
			asked: (f) =>
				f.force === true
					? { order: "Force stop", risk: "Like pulling the plug: unsaved data is lost." }
					: { order: "Shut down", risk: "It stops serving until started again." },
			guidance: "Leave `force` out first, and use it only when the guest doesn't shut down.",
			required: ["vmid"],
			optional: ["force"],
			changes: true,
			change: (f) => ({ kind: "power", action: f.force === true ? "stop" : "shutdown" }),
		},
		migrate: {
			summary: `Move a ${what} to another node.`,
			order: "Migrate",
			required: ["vmid", "target_node"],
			optional: ["target_storage", "online", ...(type === "qemu" ? (["with_local_disks"] as const) : [])],
			changes: true,
			call: (f, at) => ({
				method: "POST",
				path: `${at}/migrate`,
				params: {
					target: f.target_node,
					// A container can't move while it runs: it restarts on the other side.
					[type === "qemu" ? "online" : "restart"]: f.online,
					[type === "qemu" ? "targetstorage" : "target-storage"]: f.target_storage,
					"with-local-disks": f.with_local_disks,
				},
			}),
		},
		clone: {
			summary: `Copy a ${what} to a new number.`,
			order: "Clone",
			required: ["vmid", "newid"],
			optional: ["name", "target_node", "target_storage", "full", "description"],
			changes: true,
			call: (f, at) => ({
				method: "POST",
				path: `${at}/clone`,
				params: {
					newid: f.newid,
					[type === "qemu" ? "name" : "hostname"]: f.name,
					target: f.target_node,
					storage: f.target_storage,
					full: f.full,
					description: f.description,
				},
			}),
		},
		"template.create": {
			summary: `Turn a stopped ${what} into a template.`,
			order: "Make a template of",
			risk: "It can't run again, and there is no way back.",
			required: ["vmid"],
			changes: true,
			call: (_, at) => ({ method: "POST", path: `${at}/template` }),
		},
		"disk.resize": {
			summary: `Grow a ${what}'s disk. It can't shrink again.`,
			order: "Grow a disk of",
			required: ["vmid", "disk", "size"],
			changes: true,
			call: (f, at) => ({ method: "PUT", path: `${at}/resize`, params: { disk: f.disk, size: f.size } }),
		},
		"snapshot.list": { summary: `A ${what}'s snapshots, oldest first.`, required: ["vmid"], changes: false },
		"snapshot.create": {
			summary: `Take a snapshot of a ${what}.`,
			order: "Take a snapshot of",
			required: ["vmid", "snapshot_name"],
			optional: ["description", ...(type === "qemu" ? (["memory"] as const) : [])],
			changes: true,
			change: (f) => ({
				kind: "snapshot-create",
				snapshot: String(f.snapshot_name),
				description: typeof f.description === "string" ? f.description : "",
				memory: f.memory === true,
			}),
		},
		"snapshot.rollback": {
			summary: `Roll a ${what} back to a snapshot.`,
			order: "Roll back to a snapshot",
			risk: "Everything since the snapshot is lost.",
			required: ["vmid", "snapshot_name"],
			changes: true,
			change: (f) => ({ kind: "snapshot-rollback", snapshot: String(f.snapshot_name) }),
		},
		"snapshot.delete": {
			summary: `Delete a snapshot of a ${what}.`,
			order: "Delete a snapshot of",
			risk: "The snapshot can't be brought back.",
			required: ["vmid", "snapshot_name"],
			changes: true,
			change: (f) => ({ kind: "snapshot-delete", snapshot: String(f.snapshot_name) }),
		},
	};
	return Object.fromEntries(
		Object.entries(list).map(([name, workflow]) => [`${prefix}.${name}`, { ...of, ...workflow } satisfies Workflow]),
	);
}

const WORKFLOWS: Readonly<Record<string, Workflow>> = {
	"cluster.status": {
		category: "cluster",
		summary: "The cluster's name, quorum and member nodes.",
		required: [],
		changes: false,
		call: () => ({ method: "GET", path: "/cluster/status" }),
	},
	"guest.list": {
		category: "cluster",
		summary: "Virtual machines and containers, one short row each.",
		required: [],
		optional: ["node", "status", "search"],
		changes: false,
	},
	"node.list": { category: "node", summary: "The nodes and their load.", required: [], changes: false },
	"node.inspect": {
		category: "node",
		summary: "A node's versions, CPU, memory and load.",
		required: ["node"],
		changes: false,
		call: (f) => ({ method: "GET", path: `${nodeAt(f)}/status` }),
	},
	"node.log": {
		category: "node",
		summary: "The newest lines of a node's journal.",
		required: ["node"],
		optional: ["lines"],
		changes: false,
	},
	"node.reboot": {
		category: "node",
		summary: "Reboot a node.",
		order: "Reboot node",
		risk: "Every guest on it stops, and it is away until it is back.",
		required: ["node"],
		changes: true,
		call: (f) => ({ method: "POST", path: `${nodeAt(f)}/status`, params: { command: "reboot" } }),
	},
	"node.shutdown": {
		category: "node",
		summary: "Shut a node down.",
		order: "Shut down node",
		risk: "Every guest on it stops, and someone has to switch it on again.",
		required: ["node"],
		changes: true,
		call: (f) => ({ method: "POST", path: `${nodeAt(f)}/status`, params: { command: "shutdown" } }),
	},
	"storage.list": {
		category: "storage",
		summary: "Storages with their use, of all nodes or one.",
		required: [],
		optional: ["node"],
		changes: false,
	},
	"storage.inspect": {
		category: "storage",
		summary: "One storage's state on a node.",
		required: ["node", "storage"],
		changes: false,
		call: (f) => ({ method: "GET", path: `${storageAt(f)}/status` }),
	},
	"storage.content.list": {
		category: "storage",
		summary: "What a storage holds: disks, ISOs, templates, backups.",
		required: ["node", "storage"],
		optional: ["content", "limit"],
		changes: false,
	},
	"storage.create": {
		category: "storage",
		summary: "Add a storage definition to the cluster.",
		order: "Add storage",
		guidance: "`config` takes the type's own fields: path, server, export, pool, vgname, nodes, content.",
		required: ["storage", "storage_type"],
		optional: ["config"],
		changes: true,
		call: (f) => ({
			method: "POST",
			path: "/storage",
			params: { ...(f.config as Fields | undefined), storage: f.storage, type: f.storage_type },
		}),
	},
	"storage.download_url": {
		category: "storage",
		summary: "Have a node download an ISO, template or disk image into a storage.",
		order: "Download into storage",
		required: ["node", "storage", "download_url", "filename"],
		optional: ["content", "checksum", "checksum_algorithm"],
		changes: true,
		call: (f) => ({
			method: "POST",
			path: `${storageAt(f)}/download-url`,
			params: {
				url: f.download_url,
				filename: f.filename,
				content: f.content ?? "iso",
				checksum: f.checksum,
				"checksum-algorithm": f.checksum_algorithm,
			},
		}),
	},
	"backup.list": {
		category: "backup",
		summary: "Backups the token may see, newest first, of every storage or of one guest, node or storage.",
		required: [],
		optional: ["vmid", "node", "storage", "limit"],
		changes: false,
	},
	"backup.create": {
		category: "backup",
		guest: "guest",
		summary: "Back a virtual machine or container up now.",
		order: "Back up",
		required: ["vmid", "storage"],
		optional: ["mode", "compress", "description"],
		changes: true,
		change: (f) => ({
			kind: "backup",
			storage: String(f.storage),
			mode: (f.mode ?? "snapshot") as "snapshot" | "suspend" | "stop",
			compress: (f.compress ?? "zstd") as "0" | "gzip" | "lzo" | "zstd",
			notes: typeof f.description === "string" ? f.description : "",
		}),
	},
	"backup.restore": {
		category: "backup",
		summary: "Restore a backup as guest `vmid`.",
		order: "Restore a backup",
		risk: "With `overwrite`, the guest that has this number now is replaced, disks and all.",
		asked: (f) => ({
			order: "Restore a backup",
			risk: f.overwrite === true ? "The guest that has this number now is replaced, disks and all." : "",
		}),
		guidance: "Use a free `vmid` to look at a backup beside the original.",
		required: ["node", "backup_volid", "vmid"],
		optional: ["target_storage", "overwrite"],
		changes: true,
		call: (f) => {
			const volume = String(f.backup_volid);
			const container = /vzdump-lxc-|\/ct\//.test(volume);
			return {
				method: "POST",
				path: `${nodeAt(f)}/${container ? "lxc" : "qemu"}`,
				params: {
					vmid: f.vmid,
					storage: f.target_storage,
					force: f.overwrite,
					...(container ? { ostemplate: volume, restore: true } : { archive: volume }),
				},
			};
		},
	},
	...shared("qemu"),
	"vm.pause": { category: "vm", guest: "qemu", ...power("pause", "Pause a virtual machine.", "Pause") },
	"vm.resume": { category: "vm", guest: "qemu", ...power("resume", "Resume a paused virtual machine.", "Resume") },
	"vm.reset": {
		category: "vm",
		guest: "qemu",
		...power("reset", "Hard reset a virtual machine.", "Hard reset", "Like the reset button: unsaved data is lost."),
		guidance: "Prefer vm.restart.",
	},
	"vm.create": {
		category: "vm",
		summary: "Create a virtual machine.",
		order: "Create virtual machine",
		guidance: "Disks go in `config`, such as scsi0: local-lvm:32 for a new 32 GiB disk.",
		required: ["node", "vmid"],
		optional: ["name", "memory_mb", "cores", "ostype", "net0", "slot", "iso_volume", "config"],
		changes: true,
		call: (f) => ({
			method: "POST",
			path: `${nodeAt(f)}/qemu`,
			params: {
				...(f.config as Fields | undefined),
				vmid: f.vmid,
				name: f.name,
				memory: f.memory_mb,
				cores: f.cores,
				ostype: f.ostype,
				net0: f.net0,
				...(f.iso_volume === undefined ? {} : { [slotOf(f)]: `${f.iso_volume},media=cdrom` }),
			},
		}),
	},
	"vm.iso.attach": {
		category: "vm",
		guest: "qemu",
		summary: "Put an ISO in a virtual machine's CD slot.",
		order: "Attach an ISO to",
		required: ["vmid", "iso_volume"],
		optional: ["slot"],
		changes: true,
	},
	"vm.iso.detach": {
		category: "vm",
		guest: "qemu",
		summary: "Empty a virtual machine's CD slot.",
		order: "Eject the ISO of",
		required: ["vmid"],
		optional: ["slot"],
		changes: true,
	},
	"vm.disk.detach": {
		category: "vm",
		guest: "qemu",
		summary: "Detach a disk and keep its volume as unused.",
		order: "Detach a disk of",
		risk: "A running guest loses the disk at once.",
		required: ["vmid", "disk"],
		changes: true,
		call: (f, at) => {
			// Detaching an unused volume deletes it.
			if (String(f.disk).startsWith("unused"))
				throw new BadCall("An unused disk is detached already: use vm.disk.remove.");
			return { method: "POST", path: `${at}/config`, params: { delete: f.disk } };
		},
	},
	"vm.disk.remove": {
		category: "vm",
		guest: "qemu",
		summary: "Delete a disk and its data.",
		order: "Delete a disk of",
		risk: "The disk's data is lost.",
		required: ["vmid", "disk"],
		changes: true,
		call: (f, at) => ({ method: "PUT", path: `${at}/unlink`, params: { idlist: f.disk, force: true } }),
	},
	"vm.wait_state": {
		category: "vm",
		guest: "qemu",
		summary: "Wait until a virtual machine is running, paused or stopped.",
		required: ["vmid", "status"],
		optional: ["seconds"],
		changes: false,
	},
	"vm.agent.exec": {
		category: "guest-agent",
		guest: "qemu",
		summary: "Run a command inside a virtual machine through its guest agent.",
		order: "Run a command in",
		risk: "It runs with the guest agent's rights, usually root.",
		guidance:
			"Short and non-interactive only. `shell` posix or powershell runs `command` as a whole line. A command still " +
			"running after `seconds` answers its `pid`: read the rest with vm.agent.exec_status.",
		required: ["vmid", "command"],
		optional: ["command_args", "shell", "input_data", "seconds"],
		changes: true,
	},
	"vm.agent.exec_status": {
		category: "guest-agent",
		guest: "qemu",
		summary: "The output of a command vm.agent.exec started.",
		required: ["vmid", "pid"],
		changes: false,
	},
	"vm.agent.osinfo": agent("get-osinfo", "The guest's operating system."),
	"vm.agent.fsinfo": agent("get-fsinfo", "The guest's file systems and how full they are."),
	"vm.agent.users": agent("get-users", "Who is logged in to the guest."),
	...shared("lxc"),
	"lxc.create": {
		category: "lxc",
		summary: "Create a container.",
		order: "Create container",
		required: ["node", "vmid", "ostemplate"],
		optional: ["name", "memory_mb", "cores", "net0", "rootfs", "ssh_public_keys", "unprivileged", "config"],
		changes: true,
		call: (f) => ({
			method: "POST",
			path: `${nodeAt(f)}/lxc`,
			params: {
				...(f.config as Fields | undefined),
				vmid: f.vmid,
				ostemplate: f.ostemplate,
				hostname: f.name,
				memory: f.memory_mb,
				cores: f.cores,
				net0: f.net0,
				rootfs: f.rootfs,
				"ssh-public-keys": f.ssh_public_keys,
				unprivileged: f.unprivileged ?? true,
			},
		}),
	},
	"task.list": {
		category: "task",
		summary: "Recent tasks of the cluster, or of one node or guest.",
		required: [],
		optional: ["node", "vmid", "limit"],
		changes: false,
	},
	"task.status": {
		category: "task",
		summary: "How a task stands, and the end of its log.",
		required: ["upid"],
		changes: false,
	},
	"task.wait": {
		category: "task",
		summary: "Wait for a task to end, then answer as task.status.",
		required: ["upid"],
		optional: ["seconds"],
		changes: false,
	},
	"metrics.node": metrics("A node's", ["node"], (f) => nodeAt(f)),
	"metrics.vm": { ...metrics("A virtual machine's", ["vmid"], (_, at) => at), guest: "qemu" },
	"metrics.lxc": { ...metrics("A container's", ["vmid"], (_, at) => at), guest: "lxc" },
	"metrics.storage": metrics("A storage's", ["node", "storage"], (f) => storageAt(f)),
};

function agent(command: string, summary: string): Workflow {
	return {
		category: "guest-agent",
		guest: "qemu",
		summary,
		required: ["vmid"],
		changes: false,
		call: (_, at) => ({ method: "GET", path: `${at}/agent/${command}` }),
	};
}

function metrics(
	whose: string,
	required: readonly FieldName[],
	at: (fields: Fields, guest: string) => string,
): Workflow {
	return {
		category: "metrics",
		summary: `${whose} history as Proxmox records it (RRD).`,
		guidance:
			"`at` is in milliseconds, sizes are bytes, rates bytes per second, cpu a share of 1. Name `metrics` to keep the answer short.",
		required,
		optional: ["timeframe", "cf", "metrics"],
		changes: false,
		call: (f, guest) => ({
			method: "GET",
			path: `${at(f, guest)}/rrddata`,
			params: { timeframe: f.timeframe ?? "hour", cf: f.cf ?? "AVERAGE" },
		}),
	};
}

export const WORKFLOW_NAMES: readonly string[] = Object.keys(WORKFLOWS);

/** Arguments an agent has to put right: said to it, never sent to Proxmox. */
export class BadCall extends Error {
	constructor(text: string) {
		super(text);
		this.name = "BadCall";
	}
}

/** Workflow `name`, or `BadCall` naming near ones. */
export function workflowOf(name: string): Workflow {
	const found = Object.hasOwn(WORKFLOWS, name) ? WORKFLOWS[name] : undefined;
	if (found !== undefined) return found;
	const near = WORKFLOW_NAMES.filter((each) => each.split(".").some((part) => name.includes(part))).slice(0, 12);
	throw new BadCall(`There is no workflow ${name}.${near.length === 0 ? "" : ` Near: ${near.join(", ")}.`}`);
}

/** The workflows of `category` whose name or summary has every word of `search`, one line each. */
export function capabilities(category: string | undefined, search: string | undefined) {
	const words = (search ?? "").toLowerCase().split(/\s+/);
	return Object.entries(WORKFLOWS)
		.filter(([name, each]) => {
			const text = `${name} ${each.category} ${each.summary}`.toLowerCase();
			return (category === undefined || each.category === category) && words.every((word) => text.includes(word));
		})
		.map(([name, each]) => ({ workflow: name, summary: each.summary, asks: each.changes }));
}

/** Everything about workflow `name`: its fields, what it risks, and an example call's fields. */
export function workflowHelp(name: string) {
	const { category, summary, required, optional = [], changes, risk, guidance } = workflowOf(name);
	const field = (each: FieldName) => {
		const { type, about, options, min, max }: FieldSpec = FIELDS[each];
		return {
			name: each,
			type: type === "strings" ? "string[]" : type === "map" ? "object" : type,
			about,
			...(options === undefined ? {} : { options: [...options] }),
			...(type !== "integer" || min === undefined ? {} : { min }),
			...(type !== "integer" || max === undefined ? {} : { max }),
		};
	};
	return {
		workflow: name,
		category,
		summary,
		asks: changes,
		...(risk === undefined ? {} : { risk }),
		...(guidance === undefined ? {} : { guidance }),
		required: required.map(field),
		optional: optional.map(field),
	};
}

/** `given` checked against workflow `name`: only its fields, all it needs, each of its kind; else `BadCall`. */
export function checkFields(name: string, given: Fields): Fields {
	const workflow = workflowOf(name);
	const known: readonly string[] = [...workflow.required, ...(workflow.optional ?? [])];
	const wrong = [
		...Object.keys(given)
			.filter((key) => !known.includes(key))
			.map((key) => `it has no field ${key}`),
		...workflow.required
			.filter((key) => given[key] === undefined || given[key] === "")
			.map((key) => `it needs ${key}`),
		...known.flatMap((key) => {
			const problem = given[key] === undefined ? undefined : fault(FIELDS[key as FieldName], given[key]);
			return problem === undefined ? [] : [`${key} ${problem}`];
		}),
	];
	if (wrong.length > 0) throw new BadCall(`${name}: ${wrong.join("; ")}. Its fields: ${known.join(", ") || "none"}.`);
	return Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));
}

/** What is wrong with `value` as `spec`, if anything. */
function fault({ type, options, pattern, min, max }: FieldSpec, value: unknown): string | undefined {
	switch (type) {
		case "integer":
			if (typeof value !== "number" || !Number.isInteger(value)) return "must be a whole number";
			if (min !== undefined && value < min) return `must be at least ${min}`;
			return max !== undefined && value > max ? `must be at most ${max}` : undefined;
		case "boolean":
			return typeof value === "boolean" ? undefined : "must be true or false";
		case "strings":
			return Array.isArray(value) && value.length <= 100 && value.every((each) => typeof each === "string")
				? undefined
				: "must be a list of strings";
		case "map":
			return isParams(value) ? undefined : "must be an object of strings, numbers and booleans";
		case "string":
			if (typeof value !== "string") return "must be a string";
			if (options !== undefined && !options.includes(value)) return `must be one of ${options.join(", ")}`;
			if (max !== undefined && value.length > max) return `must be at most ${max} characters`;
			return pattern !== undefined && !pattern.test(value) ? "isn't written as Proxmox takes it" : undefined;
	}
}

/** Whether `value` is a flat object Proxmox can take as fields. */
export function isParams(value: unknown): value is Fields {
	const plain = (each: unknown) => ["string", "number", "boolean"].includes(typeof each);
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		Object.entries(value).every(
			([key, each]) => /^[A-Za-z][\w-]*$/.test(key) && (plain(each) || (Array.isArray(each) && each.every(plain))),
		)
	);
}

/** A raw request's path as sent, and what it takes: `free` to read, `ask` a person, or `refused` whoever approves. */
export type RawRequest = { readonly path: string; readonly rule: "free" | "ask" | "refused"; readonly why: string };

/** Calls that hand out a way in (consoles, tickets, tunnels) or run other calls unseen. */
const WAYS_IN =
	/^(?:vncproxy|vncwebsocket|termproxy|spiceproxy|vncshell|spiceshell|mtunnel|mtunnelwebsocket|remote_migrate|execute)$/;
/** Reads that reach into a guest or its backups, show its login, or make the node fetch or scan something. */
const PRYING = /^(?:file-read|file-restore|cloudinit|scan|query-url-metadata|query-oci-repo-tags)$/;

/** Reads `typed`, a path of the Proxmox API with or without `/api2/json`, into the one form checked and sent. */
export function rawRequest(method: string, typed: string): RawRequest {
	const plain = typed.trim().replace(/^\/?api2\/(?:json|extjs)(?=\/|$)/, "");
	if (/[?#\s]/.test(plain))
		throw new BadCall("The path takes no query, fragment or space: put parameters in `params`.");
	let parts: string[];
	try {
		parts = plain
			.split("/")
			.filter((part) => part !== "")
			.map(decodeURIComponent);
	} catch {
		throw new BadCall("The path isn't encoded well.");
	}
	// biome-ignore lint/suspicious/noControlCharactersInRegex: a control character has no place in a path.
	if (parts.length === 0 || parts.some((part) => /^\.{1,2}$|[\\/\u0000-\u001f]/.test(part)))
		throw new BadCall("That is no path of the Proxmox API, such as /nodes/pve/status.");
	const path = `/${parts.map((part) => encodeURIComponent(part).replaceAll("%3A", ":")).join("/")}`;
	if (parts.some((part) => WAYS_IN.test(part)))
		return { path, rule: "refused", why: "Consoles, tunnels and batch calls aren't open to agents." };
	if (method !== "GET" && parts[0] === "access")
		return { path, rule: "refused", why: "Agents don't change who may do what in Proxmox." };
	if (method !== "GET") return { path, rule: "ask", why: "" };
	return { path, rule: parts.some((part) => PRYING.test(part)) ? "ask" : "free", why: "" };
}
