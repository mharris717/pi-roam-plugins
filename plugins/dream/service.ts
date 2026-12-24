// The Dream service: one per server. It keeps the derived index in step with the notes folders, answers cited recall
// from it, and runs Dreams: Orient (read the notes), Signal (read what was said in sessions since), Consolidate (a
// session of its own asks the model), Prune and index (write the notes, checked against what was read). A Dream outlives
// the call that started it. The nightly round starts the ones that are due.

import {
	type Context,
	type Ctx,
	callerKeyOf,
	type EpochMs,
	epochNow,
	epochOf,
	type Host,
	NO_TIME,
	type PersonId,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	type SessionId,
	sessionOf,
	sleep,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { type MachineKeep, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionControl, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Changes, DreamBook, DreamSessions } from "./book.ts";
import {
	type Cause,
	type Coverage,
	type DreamConfig,
	type DreamResult,
	MAX_MAP,
	MAX_PASSAGE,
	type NotesId,
	type Passage,
	type Running,
	SOURCE_STALE,
	type Trigger,
} from "./contract.ts";
import {
	dayOf,
	hasList,
	indexText,
	journalText,
	MAX_CHANGES,
	type Plan,
	parsePlan,
	promptOf,
	refusalOf,
	type SessionSignal,
	type ShownNote,
	timeOf,
	zoneOf,
} from "./dream-text.ts";
import type { Hit, NotesIndex } from "./index-store.ts";
import { messages } from "./messages.ts";
import { startModel } from "./model.ts";
import { dueSlot } from "./nightly.ts";
import {
	chunkIdOf,
	cutTo,
	gistOf,
	INDEX_FILE,
	JOURNAL_FOLDER,
	linesOf,
	parseChunkId,
	revisionOf,
	titleOf,
} from "./notes.ts";
import { isOfPath, NoteChanged, NotesFolder, type NoteText } from "./notes-folder.ts";
import { dreamPlugin } from "./plugin.ts";
import { everyNotes, readableSessions, type SessionBelow, saidSince } from "./sessions.ts";
import { takeBack } from "./undo.ts";

type ServerCtx = Ctx<PiRoamPrincipal>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** What a Dream shows the model at most, in characters: the notes, the journal, one session, every session. */
const NOTES_CHARS = 100_000;
const JOURNAL_CHARS = 20_000;
const SESSION_CHARS = 40_000;
const SESSIONS_CHARS = 240_000;
/** How long the model may take. */
const ANSWER_MS = 30 * 60 * 1000;
/** How long an idle session without an answer is waited for: a run starts a moment after its input. */
const IDLE_MS = 60 * 1000;
const POLL_MS = 1_000;

const NOT_CHECKED: Coverage = { files: 0, chunks: 0, bytes: 0, skipped: 0, checkedAt: NO_TIME, error: null };

export interface ServiceDeps {
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly index: NotesIndex;
	/** The machines' connections now. */
	readonly machines: () => MachineKeep;
	readonly pollMs?: number;
}

/** What of a notes thing lives in memory only. */
interface Live {
	coverage: Coverage;
	/** The start of the index file, as it was when last checked. */
	map: string;
	running: Running | null;
	cancel: ((reason: Error) => void) | undefined;
	/** The end of the last use of its index: uses run one after another. */
	turn: Promise<unknown>;
	readonly listeners: Set<() => void>;
}

interface At {
	readonly notes: NotesId;
	readonly workspace: WorkspaceId;
}

/** Why a Dream ended without its notes. */
class DreamEnd extends Error {
	readonly outcome: "skipped" | "failed";
	readonly cause: Cause;
	constructor(cause: Cause, detail = "") {
		super(detail);
		this.outcome = cause === "quiet" ? "skipped" : "failed";
		this.cause = cause;
	}
}

export class DreamService {
	readonly #deps: ServiceDeps;
	/** The service's life: its end stops every Dream. */
	readonly #context: Context;
	readonly #live = new Map<NotesId, Live>();

	constructor(deps: ServiceDeps, context: Context) {
		this.#deps = deps;
		this.#context = context;
	}

	// What is live

	coverage(notes: NotesId): Coverage {
		return this.#of(notes).coverage;
	}

	map(notes: NotesId): string {
		return this.#of(notes).map;
	}

	running(notes: NotesId): Running | null {
		return this.#of(notes).running;
	}

	/** Calls `changed` at each change of `coverage`, `map` or `running`; answers its end. */
	listen(notes: NotesId, changed: () => void): () => void {
		const { listeners } = this.#of(notes);
		listeners.add(changed);
		return () => void listeners.delete(changed);
	}

	#of(notes: NotesId): Live {
		let live = this.#live.get(notes);
		if (live === undefined) {
			const coverage = { ...NOT_CHECKED, ...this.#deps.index.counts(notes) };
			live = { coverage, map: "", running: null, cancel: undefined, turn: Promise.resolve(), listeners: new Set() };
			this.#live.set(notes, live);
		}
		return live;
	}

	#set(notes: NotesId, change: Partial<Pick<Live, "coverage" | "map" | "running">>): void {
		const live = this.#of(notes);
		Object.assign(live, change);
		for (const changed of live.listeners) changed();
	}

	/** Everything kept of a notes thing that is gone. */
	forget(notes: NotesId): void {
		this.#live.get(notes)?.cancel?.(new DreamEnd("stopped"));
		this.#live.delete(notes);
		this.#deps.index.forget(notes);
	}

	// The index and its recall

	/** Compares the folder with the index and reads what changed; `anew` reads everything again. */
	async sync(at: At, anew: boolean, ctx: ServerCtx): Promise<void> {
		await this.#inTurn(at.notes, async () => {
			const folder = await this.#folder(at, ctx);
			if (anew) {
				this.#deps.index.forget(at.notes);
				await this.#folder(at, ctx);
			}
			await this.#sync(at.notes, folder, ctx);
		});
	}

	/** The passages that match `query` best, each read again from its file before it is answered. */
	async query(at: At, query: string, limit: number, ctx: ServerCtx): Promise<Passage[]> {
		return this.#inTurn(at.notes, async () => {
			const folder = await this.#folder(at, ctx);
			await this.#sync(at.notes, folder, ctx);
			let stale = "";
			// A file that changes while it is read is indexed again, twice at most.
			for (let round = 0; round < 3; round++) {
				const hits = this.#deps.index.search(at.notes, query, limit);
				const checked = await this.#check(at.notes, folder, hits, ctx);
				if (typeof checked !== "string") return checked;
				stale = checked;
			}
			throw sourceStale(stale);
		});
	}

	/** The passage `chunkId` names, while its file is the one it was cited from. */
	async get(at: At, chunkId: string, ctx: ServerCtx): Promise<Passage> {
		const ref = parseChunkId(chunkId);
		if (ref === undefined) {
			throw new PluginError(dreamPlugin.id("no-passage"), "dream: that is no chunkId a query answered", {
				message: messages.message("noPassage"),
			});
		}
		const folder = await this.#folder(at, ctx);
		const note = await folder.read(ref.path, ctx);
		if (note === undefined || !note.revision.startsWith(ref.revision)) throw sourceStale(ref.path);
		const lines = linesOf(note.text);
		if (ref.endLine > lines.length) throw sourceStale(ref.path);
		return passageOf(ref.path, note.revision, ref, lines.slice(ref.startLine - 1, ref.endLine).join("\n"));
	}

	/** Runs `use` once every earlier use of these notes' index ended. */
	#inTurn<T>(notes: NotesId, use: () => Promise<T>): Promise<T> {
		const live = this.#of(notes);
		const run = live.turn.then(use);
		live.turn = run.catch(() => {});
		return run;
	}

	/** The notes folder, reached now, with the index on it. */
	async #folder(at: At, ctx: ServerCtx): Promise<NotesFolder> {
		const { location } = (await ctx.get(DreamBook, { notes: at.notes })).config.value;
		try {
			if (location === null) throw new Error("no folder is chosen");
			const things = await ctx.get(Things, {});
			const machine = await reachMachine(things, this.#deps.machines(), at.workspace, location.machine, ctx);
			if (machine === undefined) throw new Error("the machine can't be reached here");
			const folder = await NotesFolder.open(machine.env, location.folder, ctx);
			this.#deps.index.startAt(at.notes, `${location.machine}\n${location.folder}`);
			return folder;
		} catch (error) {
			if (ctx.abortSignal?.aborted === true) throw error;
			const why = folderDetail(error);
			this.#set(at.notes, {
				coverage: {
					...this.coverage(at.notes),
					...this.#deps.index.counts(at.notes),
					checkedAt: epochNow(),
					error: why,
				},
			});
			throw folderUnreadable(why);
		}
	}

	async #sync(notes: NotesId, folder: NotesFolder, ctx: ServerCtx): Promise<void> {
		const { index } = this.#deps;
		const { files, skipped } = await folder.list(ctx);
		const known = new Map(index.files(notes).map((file) => [file.path, file]));
		let left = skipped;
		for (const file of files) {
			const before = known.get(file.path);
			known.delete(file.path);
			if (before?.size === file.size && before.mtimeMs === file.mtimeMs) continue;
			const note = await folder.read(file.path, ctx).catch((error: unknown) => {
				ctx.abortSignal?.throwIfAborted();
				void error;
				return undefined;
			});
			if (note === undefined) {
				left++;
				index.remove(notes, file.path);
			} else index.put(notes, file, note.text);
		}
		for (const path of known.keys()) index.remove(notes, path);
		const map = await folder.read(INDEX_FILE, ctx).catch(() => undefined);
		ctx.abortSignal?.throwIfAborted();
		this.#set(notes, {
			map: cutTo(map?.text.trim() ?? "", MAX_MAP),
			coverage: { ...index.counts(notes), skipped: left, checkedAt: epochNow(), error: null },
		});
	}

	/**
	 * `hits` as passages while every file is the one indexed; else the path of a file that changed, the index brought up
	 * to it.
	 */
	async #check(
		notes: NotesId,
		folder: NotesFolder,
		hits: readonly Hit[],
		ctx: ServerCtx,
	): Promise<Passage[] | string> {
		const { index } = this.#deps;
		const revisions = new Map<string, NoteText | undefined>();
		let stale: string | undefined;
		for (const { path, revision } of hits) {
			if (revisions.has(path)) continue;
			const note = await folder.read(path, ctx);
			revisions.set(path, note);
			if (note?.revision === revision) continue;
			stale = path;
			// Size and time unknown here: the next comparison reads the file once more.
			if (note === undefined) index.remove(notes, path);
			else index.put(notes, { path, size: Buffer.byteLength(note.text), mtimeMs: 0 }, note.text);
		}
		return stale ?? hits.map((hit) => passageOf(hit.path, hit.revision, hit, hit.text));
	}

	// Dreams

	/** Refuses while a Dream is under way: it would write what it read in one folder into another. */
	checkIdle(notes: NotesId): void {
		if (this.running(notes) !== null) throw dreaming();
	}

	/** Starts a Dream for `person`; refused while one is under way. It goes on after this answers. */
	async start(at: At, person: PersonId, trigger: Trigger, days: number, ctx: ServerCtx): Promise<void> {
		const live = this.#of(at.notes);
		if (live.running !== null) {
			throw dreaming();
		}
		const startedAt = epochNow();
		const { context, cancel } = withCancel(this.#context);
		live.cancel = cancel;
		this.#set(at.notes, { running: { phase: "orient", trigger, startedAt, session: null } });
		try {
			await (await ctx.get(DreamBook, { notes: at.notes })).begin({ at: startedAt, trigger, session: null }, ctx);
		} catch (error) {
			live.cancel = undefined;
			this.#set(at.notes, { running: null });
			throw error;
		}
		let dreamed: Promise<void> | undefined;
		void this.#deps.host
			.root((root) => {
				dreamed = this.#dream(at, person, { trigger, startedAt, days }, root);
				return dreamed;
			}, context)
			// A stop rejects at once: the Dream is over once its end is written.
			.catch((error: unknown) => {
				if (dreamed === undefined) throw error;
				return dreamed;
			})
			.catch((error: unknown) => {
				// The server is stopping: its next start says the Dream was interrupted.
				if (this.#context.abortSignal?.aborted !== true) {
					reportError(`dream: ${at.notes}: the Dream could not be ended`, error, this.#context);
				}
			})
			.finally(() => {
				live.cancel = undefined;
				this.#set(at.notes, { running: null });
			});
	}

	/** Stops the Dream under way, its session's run with it. */
	async stop(notes: NotesId): Promise<void> {
		const { running, cancel } = this.#of(notes);
		if (running === null) return;
		cancel?.(new DreamEnd("stopped"));
		const { session } = running;
		// As the server: a session's control takes no one else, and who may stop a Dream was asked before.
		if (session !== null) {
			await this.#deps.host.root(
				async (root) => (await root.get(SessionControl, { session })).stop({}, root),
				this.#context,
			);
		}
	}

	/**
	 * Takes back the files the last Dream that changed any wrote; answers those left, changed since. The sessions it read
	 * count as unread again.
	 */
	async undo(at: At, ctx: ServerCtx): Promise<string[]> {
		this.checkIdle(at.notes);
		const book = await ctx.get(DreamBook, { notes: at.notes });
		const { changes } = book.record.value;
		if (changes === null) return [];
		const kept = await this.#inTurn(at.notes, async () => {
			const folder = await this.#folder(at, ctx);
			const left = await takeBack(folder, changes, ctx);
			// The list came back as it was, and a note left alone may read otherwise by now.
			if (left.length > 0) await relist(folder, ctx);
			return left;
		});
		await (await ctx.get(DreamSessions, {})).putBack({ notes: at.notes, read: changes.read }, ctx);
		await book.undone(ctx);
		await this.sync(at, false, ctx);
		return kept;
	}

	/** Runs one Dream to its end and records how it ended. */
	async #dream(
		at: At,
		person: PersonId,
		run: { readonly trigger: Trigger; readonly startedAt: EpochMs; readonly days: number },
		ctx: ServerCtx,
	): Promise<void> {
		const tally: Tally = { sessions: 0, waiting: 0, written: [], pruned: [], refused: [], session: null };
		const changed: Changed = { stamp: stampOf(run.startedAt), files: [], read: [] };
		let end: DreamEnd | undefined;
		try {
			await this.#phases(at, person, run, tally, changed, ctx);
		} catch (error) {
			if (this.#context.abortSignal?.aborted === true) throw error;
			const reason: unknown = ctx.abortSignal?.reason;
			if (reason instanceof DreamEnd) end = reason;
			else if (error instanceof DreamEnd) end = error;
			else {
				reportError(`dream: ${at.notes}: a Dream failed`, error, ctx);
				end = new DreamEnd("failed", detailOf(error));
			}
		}
		const result: DreamResult = {
			outcome: end?.outcome ?? "done",
			cause: end?.cause ?? null,
			detail: cutTo(end?.message ?? "", 500),
			trigger: run.trigger,
			startedAt: run.startedAt,
			endedAt: epochNow(),
			...tally,
			written: tally.written.slice(0, 100),
			pruned: tally.pruned.slice(0, 100),
			refused: tally.refused.slice(0, 100).map((line) => cutTo(line, 300)),
		};
		const changes = changed.files.length === 0 ? null : { ...changed, at: result.endedAt };
		// A stopped Dream's own context has ended: its end is written in the service's.
		await this.#deps.host.root(
			async (root) => (await root.get(DreamBook, { notes: at.notes })).end({ result, changes }, root),
			this.#context,
		);
	}

	async #phases(
		at: At,
		person: PersonId,
		run: { readonly trigger: Trigger; readonly startedAt: EpochMs; readonly days: number },
		tally: Tally,
		changed: Changed,
		ctx: ServerCtx,
	): Promise<void> {
		const book = await ctx.get(DreamBook, { notes: at.notes });
		const sessions = await ctx.get(DreamSessions, {});
		const config = book.config.value;
		const things = await ctx.get(Things, {});
		const answer = await things.answerOf(
			{ workspace: at.workspace, thing: at.notes, callerKey: callerKeyOf({ kind: "person", person }) },
			ctx,
		);
		if (answer?.ticks.includes("run") !== true) throw new DreamEnd("noAccess");
		const phase = (now: Running["phase"]) => {
			const { running } = this.#of(at.notes);
			if (running !== null) this.#set(at.notes, { running: { ...running, phase: now, session: tally.session } });
		};

		// Orient
		const orient = await this.#orient(at, ctx);

		// Signal
		phase("signal");
		const from = run.startedAt - run.days * DAY_MS;
		const signals: SessionSignal[] = [];
		const through: { readonly session: SessionId; readonly through: EpochMs }[] = [];
		/** One session that can't be read holds back no other; a later Dream tries it again. */
		const saidIn = (candidate: SessionBelow, since: number, max: number) =>
			saidSince(candidate, since, max, ctx).catch((error: unknown) => {
				ctx.abortSignal?.throwIfAborted();
				reportError(`dream: session ${candidate.session} could not be read`, error, ctx);
				return undefined;
			});
		const unread: Candidate[] = [];
		const known: Candidate[] = [];
		const candidates = await readableSessions(this.#deps.host, at.workspace, person, from, ctx);
		// The oldest first: what doesn't fit keeps its place for the next Dream.
		for (const candidate of candidates.toSorted((a, b) => a.touchedAt - b.touchedAt)) {
			const { session, touchedAt } = candidate;
			if (await sessions.isDream({ session }, ctx)) continue;
			const read = Math.max(from, await sessions.through({ notes: at.notes, session }, ctx));
			// Asked for no text, it answers the newest message's time alone.
			const isNew = touchedAt > read && ((await saidIn(candidate, read, 0))?.through ?? NO_TIME) > read;
			// By night only what no Dream has read; by hand all of the days asked for.
			if (isNew) unread.push({ ...candidate, since: run.trigger === "manual" ? from : read });
			else if (run.trigger === "manual") known.push({ ...candidate, since: from });
		}
		let left = SESSIONS_CHARS;
		// What no Dream has read goes first, so that Dreams by hand reach every session too.
		for (const [at, candidate] of [...unread, ...known].entries()) {
			const { session } = candidate;
			const max = Math.min(left, SESSION_CHARS);
			const said = left < 1_000 ? undefined : await saidIn(candidate, candidate.since, max);
			// Cut only because the others took the room: whole in the next Dream.
			if (left < 1_000 || (said?.cut === true && max < SESSION_CHARS)) {
				if (at < unread.length) tally.waiting++;
				continue;
			}
			if (said === undefined || said.through === NO_TIME) continue;
			signals.push({ text: said.text, cut: said.cut });
			through.push({ session, through: said.through });
			left -= said.text.length;
		}
		if (signals.length === 0) throw new DreamEnd("quiet");
		tally.sessions = signals.length;

		// Consolidate
		phase("consolidate");
		const now = new Date(run.startedAt);
		const prompt = promptOf({
			day: `${dayOf(now)}, ${timeOf(now)} ${zoneOf(now)}`,
			notes: [...orient.shown].map(([path, { text }]) => ({ path, text })),
			listed: orient.listed,
			journals: await this.#journals(at, now, run.days, ctx),
			sessions: signals,
			fence: crypto.randomUUID().slice(0, 8),
		});
		const plan = await this.#consolidate(at, person, config, prompt, run, tally, () => phase("consolidate"), ctx);

		// Put away before the writing, which can take long on another machine: nobody is told that this session finished.
		if (tally.session !== null) await this.#archive(at.workspace, tally.session, ctx);

		// Prune and index
		phase("prune");
		await this.#write(at, plan, orient.shown, now, signals, tally, changed, ctx);
		for (const row of through) {
			const key = { notes: at.notes, session: row.session };
			const before = await sessions.through(key, ctx);
			if (row.through <= before) continue;
			await sessions.advance({ ...key, through: row.through }, ctx);
			changed.read.push({ session: row.session, before, after: row.through });
		}
	}

	/** Reads the notes, the newest first, as many as fit whole; the others by title. */
	async #orient(
		at: At,
		ctx: ServerCtx,
	): Promise<{ readonly shown: Map<string, NoteText>; readonly listed: { path: string; title: string }[] }> {
		let folder: NotesFolder;
		try {
			folder = await this.#folder(at, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			throw new DreamEnd("noFolder", this.coverage(at.notes).error ?? folderDetail(error));
		}
		const shown = new Map<string, NoteText>();
		const listed: { path: string; title: string }[] = [];
		let left = NOTES_CHARS;
		const { files } = await folder.list(ctx);
		for (const { path } of files.toSorted((a, b) => b.mtimeMs - a.mtimeMs)) {
			if (isDreams(path)) continue;
			const note = await folder.read(path, ctx);
			if (note === undefined) continue;
			if (note.text.length <= left) {
				shown.set(path, note);
				left -= note.text.length;
			} else if (listed.length < 500) listed.push({ path, title: titleOf(note.text) });
		}
		return { shown, listed };
	}

	/** The journal's pages of the last `days` days, the newest first, as many as fit whole. */
	async #journals(at: At, now: Date, days: number, ctx: ServerCtx): Promise<ShownNote[]> {
		const folder = await this.#folder(at, ctx);
		const pages: ShownNote[] = [];
		let left = JOURNAL_CHARS;
		for (let back = 0; back <= days; back++) {
			const path = journalOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
			const page = await folder.read(path, ctx).catch((error: unknown) => {
				ctx.abortSignal?.throwIfAborted();
				// Such as a link in its place: writing today's page says so.
				if (!isOfPath(error)) throw error;
				return undefined;
			});
			if (page === undefined) continue;
			if (page.text.length > left) break;
			left -= page.text.length;
			pages.push({ path, text: page.text });
		}
		return pages;
	}

	/** Makes the Dream session, asks it, and reads its answer. */
	async #consolidate(
		at: At,
		person: PersonId,
		config: DreamConfig,
		prompt: string,
		run: { readonly trigger: Trigger; readonly startedAt: EpochMs },
		tally: Tally,
		made: () => void,
		ctx: ServerCtx,
	): Promise<Plan> {
		const model = config.model ?? (await startModel(at.workspace, ctx));
		if (model === undefined) throw new DreamEnd("noModel");
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: at.workspace,
				name: `Dream ${dayOf(new Date(run.startedAt))} ${timeOf(new Date(run.startedAt))}`,
				// Private: it quotes what this person may read. A scratch folder: no project's files or instructions.
				input: { shared: false, location: null, model },
				by: { kind: "person", person },
			},
			ctx,
		);
		const session = sessionOf(workspace);
		// Before anything is said in it: its agent gets no tools (`worker.ts`), and no Dream reads it.
		await (await ctx.get(DreamSessions, {})).made({ session, notes: at.notes }, ctx);
		tally.session = session;
		made();
		// The last failed Dream's session was left open to be looked at: this one takes its place.
		const { last } = (await ctx.get(DreamBook, { notes: at.notes })).record.value;
		if (last?.outcome === "failed" && last.session !== null) await this.#archive(at.workspace, last.session, ctx);
		await (await ctx.get(DreamBook, { notes: at.notes })).begin(
			{ at: run.startedAt, trigger: run.trigger, session },
			ctx,
		);
		const control = await ctx.get(SessionControl, { session });
		const requestId = `dream-${session}`;
		await control.send(
			{ text: prompt, author: { kind: "plugin", plugin: dreamPlugin.name, name: "Dream" }, requestId },
			ctx,
		);
		const bounded = withAbortSignal(AbortSignal.timeout(ANSWER_MS), ctx);
		const sentAt = Date.now();
		for (;;) {
			try {
				await sleep(this.#deps.pollMs ?? POLL_MS, bounded);
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				if (bounded.abortSignal?.aborted !== true) throw error;
				await control.stop({}, ctx);
				throw new DreamEnd("timedOut");
			}
			const { state, answers } = await control.answer({ entries: 1 }, ctx);
			if (state === "working") continue;
			const text = answers.at(-1)?.text;
			if (text !== undefined) {
				const plan = parsePlan(text);
				if (plan === undefined) throw new DreamEnd("badAnswer");
				return plan;
			}
			const summary = (await things.factsOf({ rows: [workspace] }, ctx))[0]?.summary as
				| SessionSummary
				| null
				| undefined;
			if (summary?.run === "stopped") throw new DreamEnd("stopped");
			if (summary?.run === "failed") throw new DreamEnd("modelFailed");
			if (Date.now() - sentAt > IDLE_MS) throw new DreamEnd("modelFailed");
		}
	}

	/** Writes the plan: only notes that were shown whole and are unchanged since, or new ones; the old text backed up. */
	async #write(
		at: At,
		plan: Plan,
		shown: ReadonlyMap<string, NoteText>,
		now: Date,
		signals: readonly SessionSignal[],
		tally: Tally,
		changed: Changed,
		ctx: ServerCtx,
	): Promise<void> {
		const { stamp, files } = changed;
		const folder = await this.#folder(at, ctx);
		let blocked: Error | undefined;
		/** Runs one change; one that is refused or no longer fits leaves its note alone and is told. */
		const change = async (path: string, text: string | undefined, act: () => Promise<void>) => {
			const refusal = refusalOf(path, text);
			if (refusal !== undefined) {
				tally.refused.push(`${path}: ${refusal}`);
				return;
			}
			try {
				await act();
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				if (isOfPath(error)) {
					blocked ??= error;
					tally.refused.push(`${path}: ${folderDetail(error)}`);
					return;
				}
				if (!(error instanceof NoteChanged)) throw error;
				// Only for the words: a note that can't be read is there all the same.
				const there = shown.has(path) || (await folder.read(path, ctx).catch(() => null)) !== undefined;
				if (!there) tally.refused.push(`${path}: there is no such note`);
				else tally.refused.push(shown.has(path) ? error.message : `${path}: it was not shown whole`);
			}
		};
		for (const { path, text } of plan.notes.slice(0, MAX_CHANGES)) {
			await change(path, text, async () => {
				const before = shown.get(path);
				if (before?.text === text) return;
				if (before !== undefined) await folder.backUp(path, before.text, stamp, ctx);
				await folder.write(path, text, before?.revision ?? null, ctx);
				files.push({ path, revision: revisionOf(text), before: before !== undefined });
				tally.written.push(path);
			});
		}
		for (const path of plan.prune.slice(0, MAX_CHANGES)) {
			await change(path, undefined, async () => {
				const before = shown.get(path);
				if (before === undefined) throw new NoteChanged();
				await folder.backUp(path, before.text, stamp, ctx);
				await folder.remove(path, before.revision, ctx);
				files.push({ path, revision: null, before: true });
				tally.pruned.push(path);
			});
		}
		const over = Math.max(0, plan.notes.length - MAX_CHANGES) + Math.max(0, plan.prune.length - MAX_CHANGES);
		if (over > 0) tally.refused.push(`${over} more changes than one Dream makes`);

		const noJournal = await rewrite(folder, journalOf(now), tally, changed, ctx, (before) =>
			journalText(before, {
				day: dayOf(now),
				time: `${timeOf(now)} ${zoneOf(now)}`,
				journal: plan.journal,
				sessions: signals.length,
			}),
		);
		const titles = await titlesIn(folder, ctx);
		const noIndex = await rewrite(folder, INDEX_FILE, tally, changed, ctx, (before) => indexText(before, titles));
		// A folder that takes nothing at all: the sessions wait for a Dream that can write.
		const why = blocked ?? noJournal ?? noIndex;
		if (why !== undefined && files.length === 0) throw new DreamEnd("failed", folderDetail(why));
		await folder.trimBackups(ctx);
		await this.sync(at, false, ctx);
	}

	/** Puts a Dream session away. Nothing waits for it: failing here is no failure of the Dream. */
	async #archive(parent: WorkspaceId, session: SessionId, ctx: ServerCtx): Promise<void> {
		try {
			const move = withTicks(await ctx.get(Workspace, { workspace: parent }), "move");
			await move?.archiveWorkspace({ workspace: session, archived: true }, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			reportError(`dream: session ${session} could not be archived`, error, ctx);
		}
	}

	/** Refuses a folder that can't be read, or that is Pi's own data. */
	async checkFolder(workspace: WorkspaceId, { machine, folder }: Location, ctx: ServerCtx): Promise<void> {
		const at = await reachMachine(await ctx.get(Things, {}), this.#deps.machines(), workspace, machine, ctx);
		if (at === undefined) throw folderUnreadable("the machine can't be reached here");
		const real = await at.env.canonicalPath(folder, ctx);
		if (!real.ok) throw folderUnreadable(folderDetail(real.error));
		if (at.hidden.some((hidden) => real.value === hidden || real.value.startsWith(`${hidden}/`))) {
			throw folderUnreadable("it holds Pi's own data");
		}
		try {
			await NotesFolder.open(at.env, folder, ctx);
		} catch (error) {
			throw folderUnreadable(folderDetail(error));
		}
	}

	// The nightly round

	/** Tells of the Dreams a stopped server left. Once, before the first round. */
	async recover(ctx: ServerCtx): Promise<void> {
		for (const { notes } of await this.#every(ctx)) {
			const book = await ctx.get(DreamBook, { notes });
			const { started } = book.record.value;
			if (started === null || this.running(notes) !== null) continue;
			await book.end(
				{
					changes: null,
					result: {
						outcome: "failed",
						cause: "interrupted",
						detail: "",
						trigger: started.trigger,
						startedAt: started.at,
						endedAt: epochNow(),
						sessions: 0,
						waiting: 0,
						written: [],
						pruned: [],
						refused: [],
						session: started.session,
					},
				},
				ctx,
			);
		}
	}

	/** Starts every nightly Dream that is due at `now`, each slot once whatever comes of it. */
	async round(now: Date, ctx: ServerCtx): Promise<void> {
		for (const at of await this.#every(ctx)) {
			try {
				const book = await ctx.get(DreamBook, { notes: at.notes });
				const { nightly, nightlyAt, days } = book.config.value;
				const { nightlyBy, nightlySince } = book.record.value;
				if (!nightly || nightlyBy === null || this.running(at.notes) !== null) continue;
				const slot = dueSlot(now, nightlyAt, nightlySince);
				if (slot === undefined) continue;
				await book.ran({ slot: epochOf(slot) }, ctx);
				await this.start(at, nightlyBy, "nightly", days, ctx);
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				reportError(`dream: ${at.notes}: the nightly Dream could not start`, error, ctx);
			}
		}
	}

	/** Reads every notes folder once, so that the first session after a start already has the notes' list. */
	async warm(ctx: ServerCtx): Promise<void> {
		for (const at of await this.#every(ctx)) {
			// A folder that can't be read says so in its status.
			await this.sync(at, false, ctx).catch(() => ctx.abortSignal?.throwIfAborted());
		}
	}

	async #every(ctx: ServerCtx): Promise<At[]> {
		return everyNotes(this.#deps.host, await (await ctx.get(Things, {})).pi({}, ctx), ctx);
	}
}

/** A session to read, from `since` on. */
type Candidate = SessionBelow & { readonly since: number };

/** What a Dream did to the files so far. */
interface Changed {
	readonly stamp: string;
	readonly files: Changes["files"][number][];
	readonly read: Changes["read"][number][];
}

/** The name of the backups of a Dream started at `at`. */
function stampOf(at: EpochMs): string {
	return `${new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
}

interface Tally {
	sessions: number;
	waiting: number;
	readonly written: string[];
	readonly pruned: string[];
	readonly refused: string[];
	session: SessionId | null;
}

/** The journal's page of the day of `at`. */
function journalOf(at: Date): string {
	return `${JOURNAL_FOLDER}/${dayOf(at)}.md`;
}

/** The notes of a folder as its list shows them. */
async function titlesIn(folder: NotesFolder, ctx: ServerCtx) {
	const titles: { readonly path: string; readonly title: string; readonly gist: string }[] = [];
	for (const { path } of (await folder.list(ctx)).files) {
		if (isDreams(path)) continue;
		const text = (await folder.read(path, ctx))?.text ?? "";
		titles.push({ path, title: titleOf(text), gist: gistOf(text) });
	}
	return titles;
}

/** Brings the list in the index file up to date, where it has one. Someone who saves the file meanwhile wins. */
async function relist(folder: NotesFolder, ctx: ServerCtx): Promise<void> {
	try {
		const before = await folder.read(INDEX_FILE, ctx);
		if (before === undefined || !hasList(before.text)) return;
		const text = indexText(before.text, await titlesIn(folder, ctx));
		if (text !== before.text) await folder.write(INDEX_FILE, text, before.revision, ctx);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		if (!(error instanceof NoteChanged) && !isOfPath(error)) throw error;
	}
}

/** Whether Dream writes the file itself: the index and the journal, never shown to the model as notes. */
function isDreams(path: string): boolean {
	return path === INDEX_FILE || path.startsWith(`${JOURNAL_FOLDER}/`);
}

/**
 * Rewrites one of Dream's own files from what is in it now, again when a person saved it meanwhile. Answers the error
 * when its place can't hold it.
 */
async function rewrite(
	folder: NotesFolder,
	path: string,
	tally: Tally,
	{ stamp, files }: Changed,
	ctx: ServerCtx,
	next: (before: string | undefined) => string,
): Promise<Error | undefined> {
	for (let round = 0; ; round++) {
		try {
			const before = await folder.read(path, ctx);
			const text = next(before?.text);
			if (before?.text === text) return undefined;
			if (before !== undefined) await folder.backUp(path, before.text, stamp, ctx);
			await folder.write(path, text, before?.revision ?? null, ctx);
			files.push({ path, revision: revisionOf(text), before: before !== undefined });
			tally.written.push(path);
			return undefined;
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			if (error instanceof NoteChanged && round < 2) continue;
			// Such as a link in its place: the notes themselves are written, so the Dream goes on.
			if (!(error instanceof NoteChanged) && !isOfPath(error)) throw error;
			tally.refused.push(error instanceof NoteChanged ? error.message : `${path}: ${folderDetail(error)}`);
			return error;
		}
	}
}

function passageOf(
	path: string,
	revision: string,
	{ startLine, endLine }: { readonly startLine: number; readonly endLine: number },
	text: string,
): Passage {
	const shown = cutTo(text, MAX_PASSAGE);
	return {
		chunkId: chunkIdOf(path, revision, { startLine, endLine }),
		sourceRevision: revision,
		path,
		startLine,
		endLine,
		text: shown,
		...(shown.length < text.length ? { cut: true } : {}),
	};
}

function dreaming(): PluginError {
	return new PluginError(dreamPlugin.id("dreaming"), "dream: a Dream is under way already", {
		message: messages.message("alreadyDreaming"),
	});
}

function sourceStale(path: string): PluginError {
	return new PluginError(SOURCE_STALE, `source_stale: ${path} changed since it was cited; query again`, {
		message: messages.message("sourceStale", path),
	});
}

function folderUnreadable(why: string): PluginError {
	return new PluginError(dreamPlugin.id("no-folder"), `dream: the notes folder can't be read: ${why}`, {
		message: messages.message("folderUnreadable", why),
	});
}

/** Why a folder can't be read, in words where the system has a code. */
function folderDetail(error: unknown): string {
	const why = detailOf(error);
	if (/\bENOENT\b/.test(why)) return "it doesn't exist";
	if (/\b(EACCES|EPERM)\b/.test(why)) return "Pi Roam may not open it";
	if (/\bENAMETOOLONG\b/.test(why)) return "the name is too long";
	return why;
}

/** The error's words without the path a file error ends with: who reads the notes needn't know the machine's folders. */
function detailOf(error: unknown): string {
	const words = error instanceof Error ? error.message : String(error);
	return cutTo(words.replace(/^(E[A-Z0-9]+: [^,]+), .*$/s, "$1"), 500);
}
