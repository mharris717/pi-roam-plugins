// The Proxmox cluster kind (`rcarmo.proxmox.cluster`): one Proxmox VE API endpoint, its live overview, the changes
// people and agents may make to its guests, and the request a person answers before an agent's change runs. Data only:
// every facet imports it.
import {
	admin,
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	type JsonValue,
	lit,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type PersonId,
	participant,
	type RequestId,
	type Schema,
	type Static,
	str,
	union,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { proxmoxPlugin } from "./plugin.ts";
import { describeQuestion } from "./question.ts";
import { SNAPSHOT_NAME } from "./workflows.ts";

/** The dashboard view (`rcarmo.proxmox.cluster`). */
export const ClusterView = proxmoxPlugin.view("cluster");

/** A guest's virtualization: a QEMU virtual machine or an LXC container. */
export const GuestType = oneOf("qemu", "lxc");
export type GuestType = Static<typeof GuestType>;

/** A guest's power state; `unknown` while its node can't be asked. */
export const GuestStatus = oneOf("running", "paused", "stopped", "unknown");
export type GuestStatus = Static<typeof GuestStatus>;

/** A cluster node. Figures are null while the node is offline or the token may not read them. */
export const NodeRow = obj({
	name: str(),
	online: bool(),
	/** The share of its CPUs in use, 0 to 1. */
	cpu: union([num(), nul()]),
	cpus: union([num(), nul()]),
	memory: union([num(), nul()]),
	maxMemory: union([num(), nul()]),
	disk: union([num(), nul()]),
	maxDisk: union([num(), nul()]),
	uptime: union([num(), nul()]),
});
export type NodeRow = Static<typeof NodeRow>;

/** A virtual machine or container. */
export const GuestRow = obj({
	vmid: int(),
	type: GuestType,
	name: str(),
	node: str(),
	status: GuestStatus,
	template: bool(),
	tags: arr(str()),
	/** What Proxmox has it locked for (`backup`, `migrate`, `snapshot`), or none. */
	lock: union([str(), nul()]),
	cpu: union([num(), nul()]),
	cpus: union([num(), nul()]),
	memory: union([num(), nul()]),
	maxMemory: union([num(), nul()]),
	maxDisk: union([num(), nul()]),
	uptime: union([num(), nul()]),
});
export type GuestRow = Static<typeof GuestRow>;

/** A storage as one node sees it, or once for a shared one. */
export const StorageRow = obj({
	name: str(),
	node: str(),
	type: str(),
	shared: bool(),
	available: bool(),
	used: union([num(), nul()]),
	total: union([num(), nul()]),
});
export type StorageRow = Static<typeof StorageRow>;

/** A Proxmox task: `status` is null while it runs, `OK` or its error text once it ended. */
export const TaskRow = obj({
	upid: str(),
	node: str(),
	type: str(),
	/** What it acts on: a guest's number, a storage, or empty. */
	target: str(),
	user: str(),
	startedAt: EpochMs,
	endedAt: union([EpochMs, nul()]),
	status: union([str(), nul()]),
});
export type TaskRow = Static<typeof TaskRow>;

/** The cluster as last read. */
export const Overview = obj({
	/** The cluster's name; empty for a node that is in none. */
	cluster: str(),
	/** Whether the cluster has quorum; null for a single node. */
	quorate: union([bool(), nul()]),
	version: str(),
	nodes: arr(NodeRow),
	guests: arr(GuestRow),
	storages: arr(StorageRow),
	tasks: arr(TaskRow),
	readAt: EpochMs,
});
export type Overview = Static<typeof Overview>;

/**
 * Why Proxmox can't be read: `unreachable` (no connection), `untrusted` (its certificate is signed by nobody known),
 * `changed` (its certificate isn't the one trusted), `unauthorized` (the token is refused), `forbidden` (the token
 * lacks a privilege), `error` (anything else it answered).
 */
export const ProblemKind = oneOf("unreachable", "untrusted", "changed", "unauthorized", "forbidden", "error");
export type ProblemKind = Static<typeof ProblemKind>;

/** How the connection stands. */
export const Status = union([
	obj({ kind: lit("unconfigured") }),
	obj({ kind: lit("connecting") }),
	obj({ kind: lit("online") }),
	obj({ kind: lit("failed"), problem: ProblemKind, detail: str(), at: EpochMs }),
]);
export type Status = Static<typeof Status>;

/** What agents may do beyond reading: nothing, or changes a person approves one by one. */
export const AgentAccess = oneOf("readonly", "ask");
export type AgentAccess = Static<typeof AgentAccess>;

/** The connection as its managers see it: never the token's secret. */
export const Connection = obj({
	/** `https://host:port`; empty while none is set. */
	url: str(),
	/** `user@realm!token`. */
	tokenId: str(),
	/** The SHA-256 fingerprint trusted; empty when public certificate authorities vouch for it. */
	fingerprint: str(),
});
export type Connection = Static<typeof Connection>;

/** A server certificate, shown to a person before it is trusted. */
export const Certificate = obj({ fingerprint: str(), subject: str(), issuer: str(), validTo: str() });
export type Certificate = Static<typeof Certificate>;

/** What a connection attempt came to: connected, or a certificate a person must trust first. */
export const ConnectResult = union([
	obj({ kind: lit("connected") }),
	obj({ kind: lit("untrusted"), certificate: Certificate }),
]);

/** A guest's number, as Proxmox bounds it. */
export const Vmid = int({ min: 100, max: 999_999_999 });

/** A power action. Containers take only `start`, `shutdown`, `reboot` and `stop`. */
export const PowerAction = oneOf("start", "shutdown", "reboot", "stop", "reset", "pause", "resume");
export type PowerAction = Static<typeof PowerAction>;

export const SnapshotName = str({ min: 2, max: 40, pattern: SNAPSHOT_NAME });

/** One change to one guest, as the dashboard makes it. */
export const Change = union([
	obj({ kind: lit("power"), action: PowerAction }),
	obj({
		kind: lit("snapshot-create"),
		snapshot: SnapshotName,
		description: str({ max: 500 }),
		/** Also keep a running virtual machine's memory. */
		memory: bool(),
	}),
	obj({ kind: lit("snapshot-rollback"), snapshot: SnapshotName }),
	obj({ kind: lit("snapshot-delete"), snapshot: SnapshotName }),
	obj({
		kind: lit("backup"),
		storage: str({ min: 1, max: 100 }),
		mode: oneOf("snapshot", "suspend", "stop"),
		compress: oneOf("0", "gzip", "lzo", "zstd"),
		notes: str({ max: 500 }),
	}),
]);
export type Change = Static<typeof Change>;

/** What a change came to: Proxmox's task, still running after a short wait, done, or failed with its words. */
export const ChangeResult = obj({
	node: str(),
	upid: str(),
	state: oneOf("running", "done", "failed"),
	detail: str(),
});
export type ChangeResult = Static<typeof ChangeResult>;

/** A guest's snapshot. */
export const SnapshotRow = obj({
	name: str(),
	description: str(),
	/** The snapshot it was taken after, or empty. */
	parent: str(),
	createdAt: union([EpochMs, nul()]),
	/** Whether it holds the memory of a running machine. */
	memory: bool(),
	/** Whether the guest's present state descends from it directly. */
	current: bool(),
});
export type SnapshotRow = Static<typeof SnapshotRow>;

/** A task's state and the end of its log. */
export const TaskReport = obj({ state: oneOf("running", "done", "failed"), detail: str(), log: arr(str()) });
export type TaskReport = Static<typeof TaskReport>;

/** A guest's backup. */
export const BackupRow = obj({
	volid: str(),
	storage: str(),
	node: str(),
	vmid: union([num(), nul()]),
	createdAt: union([EpochMs, nul()]),
	size: union([num(), nul()]),
	notes: str(),
	/** Kept from being pruned or deleted. */
	protected: bool(),
});
export type BackupRow = Static<typeof BackupRow>;

/** A guest's backups, newest first, and the storages a new one can go to. */
export const Backups = obj({ backups: arr(BackupRow), storages: arr(str()) });
export type Backups = Static<typeof Backups>;

export const Timeframe = oneOf("hour", "day", "week");
export type Timeframe = Static<typeof Timeframe>;

/** Proxmox's recorded figures at one time: shares, bytes and bytes a second; null where it has none. */
export const MetricPoint = obj({
	at: EpochMs,
	cpu: union([num(), nul()]),
	memory: union([num(), nul()]),
	maxMemory: union([num(), nul()]),
	netIn: union([num(), nul()]),
	netOut: union([num(), nul()]),
	diskRead: union([num(), nul()]),
	diskWrite: union([num(), nul()]),
});
export type MetricPoint = Static<typeof MetricPoint>;

/** What the token may do somewhere in this cluster. */
export const TokenMay = obj({ read: bool(), power: bool(), snapshot: bool(), backup: bool(), commands: bool() });
export type TokenMay = Static<typeof TokenMay>;

/** Who can approve an agent's change. */
export const Approvers = obj({ people: arr(str<PersonId>()), owners: arr(str<PersonId>()) });
export type Approvers = Static<typeof Approvers>;

/** What a tried connection answered. */
export const ConnectionTest = obj({ version: str(), milliseconds: num(), may: TokenMay });
export type ConnectionTest = Static<typeof ConnectionTest>;

/** Any JSON: what a workflow answers, and the fields one takes, which `workflows.ts` checks. */
export const Json = unknown() as Schema<JsonValue>;
export const Fields = map(Json);

/** What an agent asks of Proxmox: a named workflow (`workflows.ts`), or a raw call of its API. */
export const Act = union([
	obj({ kind: lit("workflow"), workflow: str({ min: 1, max: 60 }), fields: Fields }),
	obj({
		kind: lit("request"),
		method: oneOf("GET", "POST", "PUT", "DELETE"),
		path: str({ min: 1, max: 1000 }),
		params: Fields,
	}),
]);
export type Act = Static<typeof Act>;

/** A Proxmox task's identifier (`UPID:node:...`): only the characters Proxmox writes one with. */
export const Upid = str({ min: 10, max: 400, pattern: "^UPID:[A-Za-z0-9@!:._-]+$" });

/** A Proxmox cluster, or a single Proxmox server. */
export const ClusterKind = proxmoxPlugin.thing("cluster", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: {
		status: Status,
		/** The last good reading, kept while a later one fails; null before the first. */
		overview: union([Overview, nul()]),
		agentAccess: AgentAccess,
		connection: Connection,
	},
	methods: {
		/** Reads the cluster again now. */
		refresh: method(),
		snapshots: method(obj({ vmid: Vmid }), arr(SnapshotRow)),
		task: method(obj({ upid: Upid }), TaskReport),
		backups: method(obj({ vmid: Vmid }), Backups),
		/** The figures of a guest, or of node `node` with `vmid` null. */
		metrics: method(
			obj({ node: str({ max: 100 }), vmid: union([Vmid, nul()]), timeframe: Timeframe }),
			arr(MetricPoint),
		),
		/** What the token may do, for an agent to know before it asks. */
		tokenMay: method(obj({}), TokenMay),
		/**
		 * Who can approve an agent's change where the caller works: people who may operate this cluster and may answer
		 * there. Owners apart: Pi asks one only where nobody else can answer, unless they have a role there too.
		 */
		approvers: method(obj({}), Approvers),
		/** Runs a workflow that only reads. */
		look: method(obj({ workflow: str({ min: 1, max: 60 }), fields: Fields }), Json),
		/** Makes a person's change to guest `vmid`, refused unless it is still called `guest`. Agents use `run`. */
		change: method(obj({ vmid: Vmid, guest: str(), change: Change }), ChangeResult),
		/**
		 * Does `act`. An agent's needs `approval` when it changes anything: the settled `ChangeRequest` of a person who
		 * may make the change themselves. `guest` is the name the person read: another one by now is refused.
		 */
		run: method(obj({ act: Act, guest: opt(str()), approval: opt(str<RequestId>()) }), Json),
		/**
		 * Tries a server and token, and keeps them when they work. The secret is always asked for: a stored one never
		 * follows a changed address. `fingerprint` is the certificate a person chose to trust, or empty.
		 */
		connect: method(
			obj({
				url: str({ max: 300 }),
				tokenId: str({ max: 200 }),
				secret: str({ max: 200 }),
				fingerprint: str({ max: 200 }),
			}),
			ConnectResult,
		),
		/** Tries the kept connection: its version, how long it took, and what the token may do. */
		test: method(obj({}), ConnectionTest),
		/** Forgets the server and its token. */
		disconnect: method(),
		setAgentAccess: method(obj({ access: AgentAccess })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"status",
				"overview",
				"agentAccess",
				"refresh",
				"snapshots",
				"task",
				"backups",
				"metrics",
				"look",
				"tokenMay",
			],
			atLeast: viewer,
		},
		operate: {
			label: messages.message("tickOperate"),
			gives: ["read", "change", "run", "approvers"],
			atLeast: { people: editor, agents: participant },
		},
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: ["read", "connection", "connect", "test", "disconnect", "setAgentAccess"],
			atLeast: admin,
		},
	},
});

/** A cluster's id. */
export type ClusterId = IdOf<typeof ClusterKind>;
export const ClusterId = str<ClusterId>();

/** What a person is asked before an agent's change: what, to which guest (if it is about one), of which cluster. */
export const ChangeQuestion = obj({
	cluster: ClusterId,
	clusterName: str(),
	act: Act,
	guest: union([obj({ vmid: Vmid, name: str(), type: GuestType, node: str() }), nul()]),
});
export type ChangeQuestion = Static<typeof ChangeQuestion>;

/**
 * May an agent make this change? Answered by a person in the session; the server also checks that whoever said yes may
 * operate the cluster. `notice: false`: its settlement wakes the parked call instead of starting a turn.
 */
export const ChangeRequest = proxmoxPlugin.request("change", {
	version: 1,
	input: ChangeQuestion,
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("requestTitle"),
	describe: describeQuestion,
	waiting: "Waiting for a person to approve a Proxmox change",
});
