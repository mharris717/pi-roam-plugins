// The Restic repository kind (`rcarmo.restic.repository`): what a connected repository shows, and what may be asked
// of it. Nothing here writes to a repository: every method reads it, or restores to a temporary folder.

import {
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
import { messages } from "./messages.ts";
import { resticPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The most rows one answer carries; each answer says how many there were. */
export const MAX_ROWS = 2_000;

/** The drills a repository remembers. */
export const MAX_DRILLS = 30;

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

export const GROUPINGS = ["host,paths", "host", "paths", "tags", ""] as const;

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

export const RetentionReport = obj({ checkedAt: str(), groups: arr(RetentionGroup) });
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

/**
 * `failed`: the backup didn't restore whole. `skipped`: nothing was learned (too large, no files, no room).
 * `interrupted`: the server stopped while it ran.
 */
export const DrillOutcome = union([
	lit("running"),
	lit("passed"),
	lit("failed"),
	lit("skipped"),
	lit("cancelled"),
	lit("interrupted"),
]);
export type DrillOutcome = Static<typeof DrillOutcome>;

export const Drill = obj({
	id: str(),
	/** The Restic repository it drilled: a thing connected to another one leaves these behind. */
	repositoryId: str(),
	/** The full ID once resolved; what the caller named until then. */
	snapshot: str(),
	scope: DrillScope,
	startedAt: str(),
	finishedAt: union([str(), nul()]),
	outcome: DrillOutcome,
	/** Files the drill set out to restore, and how many came back whole. */
	expected: int(),
	verified: int(),
	bytes: num(),
	/** SHA-256 over every verified file's hash and path: the same for two drills that restored the same content. */
	fingerprint: str(),
	problem: str(),
});
export type Drill = Static<typeof Drill>;

export const DrillStage = union([lit("listing"), lit("restoring"), lit("checking")]);
export type DrillStage = Static<typeof DrillStage>;

/** The repository as its readers see it: never a password, nor which credentials it has. */
export const Connection = obj({ location: str(), repositoryId: str() });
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
		/** Newest first. */
		drills: arr(Drill),
		/** What the running drill is doing; `null` when none runs. */
		stage: union([DrillStage, nul()]),
	},
	methods: {
		/** The newest snapshots first. */
		snapshots: method(obj({}), Snapshots),
		/** What one folder of a snapshot holds. */
		list: method(obj({ snapshot: SnapshotRef, path: SnapshotPath }), Listing),
		diff: method(obj({ from: SnapshotRef, to: SnapshotRef }), Comparison),
		/** What the policy would keep and remove, and which groups are stale. Removes nothing. */
		checkRetention: method(obj({}), RetentionReport),
		/** Starts a drill and answers its ID at once; `drills` carries its result. */
		startDrill: method(DrillRequest, str()),
		cancelDrill: method(obj({})),
		/** Opens the repository first: a connection that doesn't work is never saved. Owners only. */
		connect: method(
			obj({
				location: str({ min: 1, max: 2_048 }),
				password: str({ min: 1, max: 4_096 }),
				credentials: arr(Credential, { max: 20 }),
			}),
		),
		/** Owners only. */
		disconnect: method(obj({})),
		setPolicy: method(Policy),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["connection", "policy", "drills", "stage", "snapshots", "list", "diff", "checkRetention"],
			atLeast: viewer,
		},
		drill: {
			label: messages.message("tickDrill"),
			gives: ["read", "startDrill", "cancelDrill"],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "connect", "disconnect", "setPolicy"],
			atLeast: editor,
		},
	},
});

export type RepositoryId = IdOf<typeof RepositoryKind>;
export const RepositoryId = str<RepositoryId>();
