// The Dream notes kind (`rcarmo.dream.notes`): a folder of Markdown notes at a place, its cited recall (`query`, `get`)
// and its consolidation runs. The Markdown files are the truth; what the server keeps about them is derived and can be
// rebuilt at any time. Data only: every facet imports it.

import {
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Location, LocationInput, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { dreamPlugin } from "./plugin.ts";

export const DAY_MINUTES = 24 * 60;
/** The most days of sessions one Dream reads. */
export const MAX_DAYS = 30;
export const DEFAULT_DAYS = 7;
/** 03:00, in minutes after midnight on the server's clock. */
export const DEFAULT_NIGHTLY_AT = 3 * 60;
export const MAX_RESULTS = 20;
/** The longest passage a query or get answers, in characters; a longer one says it was cut. */
export const MAX_PASSAGE = 8_000;

const Days = int({ min: 1, max: MAX_DAYS });
const NightlyAt = int({ min: 0, max: DAY_MINUTES - 1 });
const ModelOrNull = union([ModelChoice, nul()]);

/** What a person sets on the notes. */
export const DreamConfig = obj({
	/** The notes folder and the machine it is on. */
	location: union([Location, nul()]),
	/** Whether a Dream runs every night. */
	nightly: bool(),
	/** When the nightly Dream runs, in minutes after midnight on the server's clock. */
	nightlyAt: NightlyAt,
	/** How many days of sessions a Dream looks back at most. */
	days: Days,
	/** The model Dream sessions use; `null`: the one new sessions here start with. */
	model: ModelOrNull,
});
export type DreamConfig = Static<typeof DreamConfig>;

/** What the index holds now: derived from the files, never the truth. */
export const Coverage = obj({
	files: int({ min: 0 }),
	chunks: int({ min: 0 }),
	bytes: int({ min: 0 }),
	/** Markdown files left out: too large, unreadable, or past the file cap. */
	skipped: int({ min: 0 }),
	/** When the folder was last compared with the index; 0: never. */
	checkedAt: EpochMs,
	/** Why the folder couldn't be read the last time. */
	error: union([str({ max: 500 }), nul()]),
});
export type Coverage = Static<typeof Coverage>;

export const Trigger = oneOf("manual", "nightly");
export type Trigger = Static<typeof Trigger>;

/** The four phases, in order. */
export const Phase = oneOf("orient", "signal", "consolidate", "prune");
export type Phase = Static<typeof Phase>;

/** The most characters of the index file a session starts with. */
export const MAX_MAP = 8_000;

/** Why a Dream was skipped or failed; each has its words in `messages`. */
export const Cause = oneOf(
	"quiet",
	"noFolder",
	"noAccess",
	"noModel",
	"modelFailed",
	"timedOut",
	"badAnswer",
	"interrupted",
	"stopped",
	"failed",
);
export type Cause = Static<typeof Cause>;

/** How a Dream ended. */
export const DreamResult = obj({
	outcome: oneOf("done", "skipped", "failed"),
	cause: union([Cause, nul()]),
	/** The error's own words, when it had any. */
	detail: str({ max: 500 }),
	trigger: Trigger,
	startedAt: EpochMs,
	endedAt: EpochMs,
	/** Sessions whose text was read. */
	sessions: int({ min: 0 }),
	/** Sessions with unread words that no longer fitted: the next Dream reads them first. */
	waiting: int({ min: 0 }),
	/** Notes written, the journal and the index file included. */
	written: arr(str(), { max: 100 }),
	/** Notes moved to the backup folder. */
	pruned: arr(str(), { max: 100 }),
	/** Changes the model asked for that Dream refused, with why. */
	refused: arr(str(), { max: 100 }),
	/** The Dream session, once it was made. */
	session: union([SessionId, nul()]),
	/** Its changes were taken back since. */
	undone: opt(bool()),
});
export type DreamResult = Static<typeof DreamResult>;

export const Running = obj({
	phase: Phase,
	trigger: Trigger,
	startedAt: EpochMs,
	session: union([SessionId, nul()]),
});
export type Running = Static<typeof Running>;

export const DreamStatus = obj({
	index: Coverage,
	running: union([Running, nul()]),
	last: union([DreamResult, nul()]),
	/** When a Dream last finished its notes; 0: never. */
	lastDreamAt: EpochMs,
	/** When the next nightly Dream is due; 0: nightly is off. */
	nextDreamAt: EpochMs,
	/** When the Dream whose changes `undo` takes back ended; 0: there is none. */
	undoAt: EpochMs,
});
export type DreamStatus = Static<typeof DreamStatus>;

/** A passage of a note, with where it is and the revision of the file it was read from. */
export const Passage = obj({
	/** Names the passage and its file's revision: what `get` takes. */
	chunkId: str({ min: 1, max: 1_200 }),
	/** The sha256 of the file's text the lines were read from. */
	sourceRevision: str({ min: 64, max: 64 }),
	/** Relative to the notes folder, with `/`. */
	path: str({ min: 1, max: 1_000 }),
	/** 1-based, inclusive. */
	startLine: int({ min: 1 }),
	endLine: int({ min: 1 }),
	text: str(),
	/** Present when `text` is only the start of these lines. */
	cut: opt(bool()),
});
export type Passage = Static<typeof Passage>;

export const QueryArgs = obj({
	query: str({ min: 1, max: 1_000 }),
	limit: opt(int({ min: 1, max: MAX_RESULTS })),
});
export const GetArgs = obj({ chunkId: str({ min: 1, max: 1_200 }) });

/** A change of the settings: a field left out stays. */
export const ConfigPatch = obj({
	location: opt(LocationInput),
	nightly: opt(bool()),
	nightlyAt: opt(NightlyAt),
	days: opt(Days),
	model: opt(ModelOrNull),
});
export type ConfigPatch = Static<typeof ConfigPatch>;

/** Dream notes' one view. */
export const NotesView = dreamPlugin.view("notes");

export const NotesKind = dreamPlugin.thing("notes", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	// Dream reads the sessions below its place, so a session, which holds none, is no place for it.
	appliesOnlyBelow: true,
	state: {
		config: DreamConfig,
		status: DreamStatus,
		/** The index file (`MEMORY.md`), at most its first `MAX_MAP` characters: what every session here starts with. */
		map: str(),
	},
	methods: {
		/** The notes' passages that match best, each checked against its file as it is now. */
		query: method(QueryArgs, obj({ results: arr(Passage) })),
		/** One passage again, by its id: refused (`source-stale`) once its file changed. */
		get: method(GetArgs, Passage),
		/** Starts a Dream over the last `days` days (the settings' when left out). */
		dream: method(obj({ days: opt(Days) })),
		/** Stops the Dream under way. */
		stop: method(),
		/** Takes back what the last Dream that wrote notes changed; answers the notes left as they are, changed since. */
		undo: method(obj({}), obj({ kept: arr(str()) })),
		/** Drops the index and reads every note again. */
		rebuild: method(),
		configure: method(ConfigPatch),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["config", "status", "map", "query", "get"],
			atLeast: viewer,
		},
		run: {
			label: messages.message("tickRun"),
			for: "people",
			gives: ["read", "dream", "stop", "undo", "rebuild"],
			atLeast: editor,
		},
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "configure"], atLeast: editor },
	},
	input: obj({
		location: LocationInput,
		nightly: opt(bool()),
		nightlyAt: opt(NightlyAt),
		days: opt(Days),
		model: opt(ModelOrNull),
	}),
});

export type NotesId = IdOf<typeof NotesKind>;
export const NotesId = str<NotesId>();

/** The refusal of a passage whose file changed since it was cited. Its text starts with `source_stale`. */
export const SOURCE_STALE = dreamPlugin.id("source-stale");
