// The Restic repository kind (`rcarmo.restic.repository`): a repository, the machine its Restic runs on, what is backed
// up to it and when, and the runs that backed up, checked, cleaned up and restored.

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nul,
	num,
	obj,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { messages } from "./messages.ts";
import { resticPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The most rows one answer carries; each answer says how many there were. */
export const MAX_ROWS = 2_000;

/** The runs a repository remembers. */
export const MAX_RUNS = 100;

export const DEFAULT_DRILL_MIB = 1_024;
export const DEFAULT_SAMPLE_FILES = 25;

/** A snapshot as a caller names it: an ID or its prefix, or `latest`. */
export const SnapshotRef = str({ pattern: "^(latest|[0-9a-f]{8,64})$" });

const SnapshotPath = str({ min: 1, max: 4_096 });

export const Snapshot = obj({
	id: str(),
	shortId: str(),
	time: str(),
	host: str(),
	user: str(),
	paths: arr(str()),
	tags: arr(str()),
	/** What the backup processed; `null` for snapshots of older Restic versions, which didn't record it. */
	files: union([int(), nul()]),
	bytes: union([num(), nul()]),
});
export type Snapshot = Static<typeof Snapshot>;

export const Snapshots = obj({ snapshots: arr(Snapshot), total: int() });
export type Snapshots = Static<typeof Snapshots>;

export const Entry = obj({
	name: str(),
	path: str(),
	type: str(),
	size: union([num(), nul()]),
	modified: str(),
	permissions: str(),
});
export type Entry = Static<typeof Entry>;

export const Listing = obj({ snapshot: str(), path: str(), entries: arr(Entry), total: int() });
export type Listing = Static<typeof Listing>;

/** `kind`: Restic's own modifiers folded to three; `modifier` keeps the original (`M`, `T`, `U`, `+`, `-`). */
export const Change = obj({
	path: str(),
	kind: union([lit("added"), lit("removed"), lit("changed")]),
	modifier: str(),
});
export type Change = Static<typeof Change>;

export const Comparison = obj({
	from: str(),
	to: str(),
	added: int(),
	removed: int(),
	changed: int(),
	addedBytes: num(),
	removedBytes: num(),
	changes: arr(Change),
	total: int(),
});
export type Comparison = Static<typeof Comparison>;

const Keep = int({ min: 0, max: 9_999 });

export const Policy = obj({
	last: Keep,
	hourly: Keep,
	daily: Keep,
	weekly: Keep,
	monthly: Keep,
	yearly: Keep,
	/** A Restic duration (`1y6m`), or empty. */
	within: str({ max: 40, pattern: "^([0-9]{1,5}[ymdh])*$" }),
	tags: arr(str({ min: 1, max: 200, pattern: "^[^,\\x00-\\x1f]+$" }), { max: 50 }),
	groupBy: union([lit("host,paths"), lit("host"), lit("paths"), lit("tags"), lit("")]),
	/** A group whose newest snapshot is older than this is stale; 0 turns the check off. */
	maxAgeHours: Keep,
});
export type Policy = Static<typeof Policy>;

export const DEFAULT_POLICY: Policy = {
	last: 0,
	hourly: 0,
	daily: 7,
	weekly: 4,
	monthly: 12,
	yearly: 0,
	within: "",
	tags: [],
	groupBy: "host,paths",
	maxAgeHours: 48,
};

/** Whether `policy` has a keep rule: Restic refuses one without. */
export function hasKeepRule(policy: Policy): boolean {
	const { last, hourly, daily, weekly, monthly, yearly, within, tags } = policy;
	return last + hourly + daily + weekly + monthly + yearly > 0 || within !== "" || tags.length > 0;
}

export const RetentionGroup = obj({
	host: str(),
	paths: arr(str()),
	tags: arr(str()),
	newest: str(),
	stale: bool(),
	keep: int(),
	/** How many snapshots the policy would remove, and the first of them. */
	remove: int(),
	removable: arr(Snapshot),
});
export type RetentionGroup = Static<typeof RetentionGroup>;

export const RetentionReport = obj({
	checkedAt: str(),
	groups: arr(RetentionGroup),
	/** Stands for exactly the snapshots due for removal: `forget` takes it, and refuses once others are due. */
	due: str(),
});
export type RetentionReport = Static<typeof RetentionReport>;

export const DrillScope = union([
	obj({ kind: lit("sample"), files: int({ min: 1, max: 500 }) }),
	obj({ kind: lit("path"), path: SnapshotPath }),
]);
export type DrillScope = Static<typeof DrillScope>;

/** A drill that would restore more than this isn't run. */
export const DrillMiB = int({ min: 1, max: 1_048_576 });

export const DrillRequest = obj({
	snapshot: SnapshotRef,
	scope: DrillScope,
	maxMiB: DrillMiB,
});
export type DrillRequest = Static<typeof DrillRequest>;

/** What is backed up; a plan without paths backs up nothing. */
export const Plan = obj({
	paths: arr(str({ min: 1, max: 4_096 }), { max: 100 }),
	/** Restic's own exclude patterns. */
	excludes: arr(str({ min: 1, max: 4_096 }), { max: 200 }),
	tags: arr(str({ min: 1, max: 200, pattern: "^[^,\\x00-\\x1f]+$" }), { max: 20 }),
	/** Leaves out other file systems mounted below the paths. */
	oneFileSystem: bool(),
	/** Makes no snapshot when nothing changed since the last one. */
	skipUnchanged: bool(),
});
export type Plan = Static<typeof Plan>;

export const EMPTY_PLAN: Plan = { paths: [], excludes: [], tags: [], oneFileSystem: false, skipUnchanged: false };

/**
 * When a run starts by itself, in the server's time zone: every hour at the minute of `at`; every day at `at`; on
 * `weekday` (0: Sunday); or on the month's first day.
 */
export const Schedule = obj({
	every: union([lit("off"), lit("hourly"), lit("daily"), lit("weekly"), lit("monthly")]),
	at: str({ pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }),
	weekday: int({ min: 0, max: 6 }),
});
export type Schedule = Static<typeof Schedule>;

/** The part of the stored data one check reads back, in percent; 0 checks the structure alone. */
export const ReadPercent = int({ min: 0, max: 100 });

export const Schedules = obj({ backup: Schedule, forget: Schedule, check: Schedule, checkPercent: ReadPercent });
export type Schedules = Static<typeof Schedules>;

export const DEFAULT_SCHEDULES: Schedules = {
	backup: { every: "off", at: "02:00", weekday: 0 },
	forget: { every: "off", at: "04:00", weekday: 0 },
	check: { every: "off", at: "05:00", weekday: 0 },
	checkPercent: 0,
};

/** When each scheduled run is due next; `null` for one that is off. */
export const NextRuns = obj({
	backup: union([str(), nul()]),
	forget: union([str(), nul()]),
	check: union([str(), nul()]),
	timeZone: str(),
});
export type NextRuns = Static<typeof NextRuns>;

export const RunKind = union([lit("backup"), lit("check"), lit("forget"), lit("restore"), lit("drill"), lit("unlock")]);
export type RunKind = Static<typeof RunKind>;

/**
 * `warning`: it did its work, but not all of it (files a backup couldn't read). `skipped`: there was nothing it could
 * do or learn. `interrupted`: the server stopped while it ran.
 */
export const RunOutcome = union([
	lit("running"),
	lit("succeeded"),
	lit("warning"),
	lit("failed"),
	lit("skipped"),
	lit("cancelled"),
	lit("interrupted"),
]);
export type RunOutcome = Static<typeof RunOutcome>;

export const Run = obj({
	id: str(),
	/** The Restic repository it was about: a thing connected to another one leaves these behind. */
	repositoryId: str(),
	kind: RunKind,
	cause: union([lit("person"), lit("agent"), lit("schedule")]),
	startedAt: str(),
	finishedAt: union([str(), nul()]),
	outcome: RunOutcome,
	/** The snapshot it made, restored or drilled; empty for a run about none. */
	snapshot: str(),
	/** What a restore or a drill took out of the snapshot; empty for a drill of random files. */
	path: str(),
	/** Where a restore wrote. */
	target: str(),
	/** The files it read, restored or verified, of how many. */
	files: int(),
	totalFiles: int(),
	/** New and changed files a backup stored. */
	changed: int(),
	bytes: num(),
	/** Bytes a backup added to the repository, or a cleanup freed in it. */
	stored: num(),
	/** The part of the stored data a check read back. */
	percent: ReadPercent,
	/** Snapshots a cleanup removed. */
	removed: int(),
	/** SHA-256 over every verified file's hash and path: the same for two drills that restored the same content. */
	fingerprint: str(),
	problem: str(),
});
export type Run = Static<typeof Run>;

export const Phase = union([lit("waiting"), lit("listing"), lit("working"), lit("verifying")]);
export type Phase = Static<typeof Phase>;

/** What the run under way is doing; `percent` is `null` while Restic can't tell. */
export const Progress = obj({
	run: str(),
	kind: RunKind,
	phase: Phase,
	percent: union([num(), nul()]),
	files: int(),
	totalFiles: int(),
	bytes: num(),
	totalBytes: num(),
	secondsLeft: union([num(), nul()]),
	current: str(),
});
export type Progress = Static<typeof Progress>;

/** What a repository takes on its storage. */
export const Stats = obj({
	snapshots: int(),
	/** Bytes stored, and what they would be uncompressed. */
	stored: num(),
	uncompressed: num(),
});
export type Stats = Static<typeof Stats>;

/** What happens to a file already there; `never`: it is left alone. */
export const Overwrite = union([lit("never"), lit("if-changed"), lit("if-newer"), lit("always")]);
export type Overwrite = Static<typeof Overwrite>;

export const RestoreRequest = obj({
	snapshot: SnapshotRef,
	path: SnapshotPath,
	/** The folder on the machine that gets the file, or what the restored folder holds. */
	target: str({ min: 1, max: 4_096 }),
	overwrite: Overwrite,
});
export type RestoreRequest = Static<typeof RestoreRequest>;

/** The repository as its readers see it: never a password, nor which credentials it has. */
export const Connection = obj({ machine: MachineId, location: str(), repositoryId: str() });
export type Connection = Static<typeof Connection>;

export const Credential = obj({ name: str({ min: 1, max: 100 }), value: str({ max: 8_192 }) });
export type Credential = Static<typeof Credential>;

export const RepositoryView = resticPlugin.view("repository");

export const RepositoryKind = resticPlugin.thing("repository", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {
		connection: union([Connection, nul()]),
		policy: Policy,
		plan: Plan,
		schedules: Schedules,
		next: NextRuns,
		/** Newest first. */
		runs: arr(Run),
		/** One run at a time; `null` when none is under way. */
		progress: union([Progress, nul()]),
	},
	methods: {
		/** The newest snapshots first. */
		snapshots: method(obj({}), Snapshots),
		/** What one folder of a snapshot holds. */
		list: method(obj({ snapshot: SnapshotRef, path: SnapshotPath }), Listing),
		diff: method(obj({ from: SnapshotRef, to: SnapshotRef }), Comparison),
		/** What the policy would keep and remove, and which groups are stale. Removes nothing. */
		checkRetention: method(obj({}), RetentionReport),
		stats: method(obj({}), Stats),
		// Each of these starts a run and answers its ID at once; `progress` and `runs` carry the rest.
		backup: method(obj({}), str()),
		check: method(obj({ percent: ReadPercent }), str()),
		drill: method(DrillRequest, str()),
		/** Writes to the machine: for a caller who may use it. */
		restoreTo: method(RestoreRequest, str()),
		/** Removes the snapshots a report says are due, and their data; refused when that has changed since. */
		forget: method(obj({ due: str() }), str()),
		/** Removes locks that no living Restic process holds. */
		unlock: method(obj({}), str()),
		cancelRun: method(obj({})),
		/**
		 * Opens the repository first (with `create`, makes it where there is none): a connection that doesn't work is
		 * never saved. Restic runs as the machine's own user, so it is for a caller who may use the machine.
		 */
		connect: method(
			obj({
				machine: MachineId,
				create: bool(),
				location: str({ min: 1, max: 2_048 }),
				password: str({ min: 1, max: 4_096 }),
				credentials: arr(Credential, { max: 20 }),
			}),
		),
		disconnect: method(obj({})),
		setPolicy: method(Policy),
		/** What is read is the machine's: for a caller who may use it. */
		setPlan: method(Plan),
		setSchedules: method(Schedules),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"connection",
				"policy",
				"plan",
				"schedules",
				"next",
				"runs",
				"progress",
				"snapshots",
				"list",
				"diff",
				"checkRetention",
				"stats",
			],
			atLeast: viewer,
		},
		run: {
			label: messages.message("tickRun"),
			gives: ["read", "backup", "check", "drill", "cancelRun"],
			atLeast: participant,
		},
		recover: {
			label: messages.message("tickRestore"),
			gives: ["read", "restoreTo"],
			// A session's own agent is Editor of what is made in it: it would write files without asking anyone.
			atLeast: { people: editor, agents: admin },
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "connect", "disconnect", "setPolicy", "setPlan", "setSchedules", "forget", "unlock"],
			atLeast: editor,
		},
	},
});

export type RepositoryId = IdOf<typeof RepositoryKind>;
export const RepositoryId = str<RepositoryId>();
