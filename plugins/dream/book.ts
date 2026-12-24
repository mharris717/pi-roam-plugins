// What the server keeps for good: each notes thing's settings and record (values of the thing, gone with it), which
// sessions Dream made, and how far each session was consolidated. Server code of this plugin only: it checks no caller.

import {
	arr,
	bool,
	EpochMs,
	eq,
	type FacetHost,
	int,
	method,
	NO_TIME,
	nul,
	obj,
	PersonId,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { DEFAULT_DAYS, DEFAULT_NIGHTLY_AT, DreamConfig, DreamResult, NotesId, NotesKind, Trigger } from "./contract.ts";
import { dreamPlugin } from "./plugin.ts";

const Started = obj({ at: EpochMs, trigger: Trigger, session: union([SessionId, nul()]) });

/** Up to when a session's words were in the notes before a Dream, and after it. */
const ReadMark = obj({ session: SessionId, before: EpochMs, after: EpochMs });

/** What one Dream did to the files, for taking it back. */
export const Changes = obj({
	/** The folder of backups its notes' former text is in. */
	stamp: str(),
	/** When it ended. */
	at: EpochMs,
	files: arr(
		obj({
			path: str(),
			/** What it wrote; `null`: it removed the note. */
			revision: union([str(), nul()]),
			/** Whether there was a note before, now in the backup. */
			before: bool(),
		}),
	),
	read: arr(ReadMark),
});
export type Changes = Static<typeof Changes>;

/** What happened to a notes thing's Dreams, for the next one. */
export const DreamRecord = obj({
	/** Who turned the nightly Dream on: it reads the sessions they may read. */
	nightlyBy: union([PersonId, nul()]),
	/** The slot last run, or when nightly was turned on: only later slots run. */
	nightlySince: EpochMs,
	/** The Dream that started and hasn't ended: left by a server that stopped meanwhile. */
	started: union([Started, nul()]),
	last: union([DreamResult, nul()]),
	lastDreamAt: EpochMs,
	/** The last Dream's that changed any file. */
	changes: union([Changes, nul()]),
});
export type DreamRecord = Static<typeof DreamRecord>;

export const Config = dreamPlugin.thingValue(NotesKind, "settings", {
	version: 1,
	schema: DreamConfig,
	empty: {
		location: null,
		nightly: false,
		nightlyAt: DEFAULT_NIGHTLY_AT,
		days: DEFAULT_DAYS,
		model: null,
	},
});

export const NEW_RECORD: DreamRecord = {
	nightlyBy: null,
	nightlySince: NO_TIME,
	started: null,
	last: null,
	lastDreamAt: NO_TIME,
	changes: null,
};

export const Record = dreamPlugin.thingValue(NotesKind, "record", {
	version: 1,
	schema: DreamRecord,
	empty: NEW_RECORD,
});

/** One notes thing's settings and record, for the service, which has no object of the thing itself. */
export const DreamBook = dreamPlugin.local("book", {
	version: 1,
	params: { notes: NotesId },
	members: {
		config: DreamConfig,
		record: DreamRecord,
		/** A Dream started, or made its session. */
		begin: method(Started),
		/** The Dream under way ended, with what it changed (`null`: nothing). */
		end: method(obj({ result: DreamResult, changes: union([Changes, nul()]) })),
		/** Its changes were taken back. */
		undone: method(),
		/** The nightly Dream of `slot` was started: it runs no second time. */
		ran: method(obj({ slot: EpochMs })),
	},
});

/** Which sessions are Dream's own, and up to when each session's words are in which notes. */
export const DreamSessions = dreamPlugin.local("sessions", {
	version: 1,
	params: {},
	members: {
		made: method(obj({ session: SessionId, notes: NotesId })),
		isDream: method(obj({ session: SessionId }), bool()),
		/** Up to when `session` was consolidated into `notes`; 0: never. */
		through: method(obj({ notes: NotesId, session: SessionId }), int<EpochMs>()),
		advance: method(obj({ notes: NotesId, session: SessionId, through: EpochMs })),
		/** Takes back what a Dream marked as read, but for sessions a later one read further. */
		putBack: method(obj({ notes: NotesId, read: arr(ReadMark) })),
		/** Forgets a session or a notes thing that is gone. Safe to repeat. */
		forgetSession: method(obj({ session: SessionId })),
		forgetNotes: method(obj({ notes: NotesId })),
	},
});

const Made = dreamPlugin.table("made", {
	version: 1,
	columns: { session: SessionId, notes: NotesId },
	key: ["session"],
});

const Through = dreamPlugin.table("through", {
	version: 1,
	columns: { notes: NotesId, session: SessionId, through: int<EpochMs>() },
	key: ["notes", "session"],
});

/** Serves `DreamBook` and `DreamSessions` on `host`. */
export function serveBook(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DreamBook, ({ notes }, self) => {
		const config = Config.at(self, notes);
		const record = Record.at(self, notes);
		return {
			config: config.value,
			record: record.value,
			begin: (started, ctx) => record.update((now) => ({ ...now, started }), ctx),
			undone: (ctx) =>
				record.update(
					({ changes, last, ...now }) => ({
						...now,
						last: last === null || last.endedAt !== changes?.at ? last : { ...last, undone: true },
						changes: null,
					}),
					ctx,
				),
			end: ({ result, changes }, ctx) =>
				record.update(
					(now) => ({
						...now,
						started: null,
						last: result,
						lastDreamAt: result.outcome === "done" ? result.endedAt : now.lastDreamAt,
						changes: changes ?? now.changes,
					}),
					ctx,
				),
			ran: ({ slot }, ctx) => record.update((now) => ({ ...now, nightlySince: slot }), ctx),
		};
	});
	host.serve(DreamSessions, (_params, self) => {
		const made = self.table(Made);
		const through = self.table(Through);
		return {
			made: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(made, row);
					return null;
				}, ctx),
			isDream: ({ session }, ctx) => self.tx(async (tx) => (await tx.get(made, { session })) !== undefined, ctx),
			through: (key, ctx) => self.tx(async (tx) => (await tx.get(through, key))?.through ?? NO_TIME, ctx),
			advance: (row, ctx) =>
				self.tx(async (tx) => {
					const { notes, session } = row;
					const before = (await tx.get(through, { notes, session }))?.through ?? NO_TIME;
					if (row.through > before) tx.put(through, row);
					return null;
				}, ctx),
			putBack: ({ notes, read }, ctx) =>
				self.tx(async (tx) => {
					for (const { session, before, after } of read) {
						if ((await tx.get(through, { notes, session }))?.through === after) {
							tx.put(through, { notes, session, through: before });
						}
					}
					return null;
				}, ctx),
			forgetSession: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(made, (row) => eq(row.session, session));
					tx.deleteWhere(through, (row) => eq(row.session, session));
					return null;
				}, ctx),
			// The sessions a gone thing's Dreams made stay marked: they still get no tools.
			forgetNotes: ({ notes }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(through, (row) => eq(row.notes, notes));
					return null;
				}, ctx),
		};
	});
}
