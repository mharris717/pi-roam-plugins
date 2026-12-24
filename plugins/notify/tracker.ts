// Turns the live list of sessions into the moments someone wants to hear of: a run finished, a run failed, a session
// waits on a person. What already held when the tracker started is never news, so a restart repeats nothing.

/** What the tracker reads of a session's row. */
export type SessionFacts = {
	readonly session: string;
	readonly name: string;
	readonly attention: "none" | "working" | "needs-you" | "failed";
	readonly touchedAt: number;
	/** `undefined` until the session's worker reported once. */
	readonly run: "idle" | "busy" | "failed" | "stopped" | undefined;
	readonly answeredAt: number;
};

/** A moment worth a notification. */
export type Moment = {
	readonly event: "completed" | "failed" | "needs-you";
	readonly session: string;
	/** `undefined` for a session whose row hasn't come yet. */
	readonly name: string | undefined;
	/** How long a finished run took, `undefined` where its start wasn't seen. */
	readonly tookMs?: number;
	/** The name of the thing in the session that waits for someone; absent when an agent asks. */
	readonly thing?: string;
};

/** A thing in a session whose row says that it needs someone: a goal that is blocked. */
export type WaitingThing = {
	readonly session: string;
	readonly thing: string;
	readonly name: string;
	readonly touchedAt: number;
};

type Known = {
	name: string | undefined;
	phase: "rest" | "working" | "needs-you" | "failed";
	/** The last answer told, or old when the session was first seen. */
	answered: number;
	/** The newest answer its row says. */
	latest: number;
	pending: ReturnType<typeof setTimeout> | undefined;
	/** When its work began: `undefined` at rest, `NaN` when that was before anyone looked. */
	began: number | undefined;
	/** The requests still open. */
	open: ReadonlySet<string>;
	/** Those of them that nobody is waited for any more: a question someone has written to the agent since. */
	passed: ReadonlySet<string>;
	/** The things that wait now, each with its name. */
	things: ReadonlyMap<string, string>;
	/** The requests and things raised since the last run that was told, or held back for them. */
	raised: Set<string>;
};

/**
 * How long a run must have ended before it is told: a queued message or a retry starts the next run at once, and two
 * runs back to back are one piece of work to whoever waits for them.
 */
export const SETTLE_MS = 1500;

/** The most sessions remembered; the ones touched longest ago go first, and only ones at rest. */
const MAX_KNOWN = 5000;

/** Follows sessions and calls `tell` for each moment. */
export class SessionTracker {
	readonly #known = new Map<string, Known>();
	readonly #startedAt: number;
	readonly #tell: (moment: Moment) => void;
	readonly #settleMs: number;
	/** Whether the sessions were read once: work that shows up later began since the look before. */
	#primed = false;
	/** Whether the things that wait were read once: what waited then is no news. */
	#thingsPrimed = false;
	/** When each thing that waits, or did, was last active then. */
	readonly #waited = new Map<string, number>();

	constructor(startedAt: number, tell: (moment: Moment) => void, settleMs = SETTLE_MS) {
		this.#startedAt = startedAt;
		this.#tell = tell;
		this.#settleMs = settleMs;
	}

	/** The sessions as they are now. */
	observe(rows: readonly SessionFacts[]): void {
		for (const row of rows) this.#row(row);
		this.#primed = true;
		this.#prune();
	}

	/** Session `session`'s open requests as they are now, each with when it was raised. */
	requests(
		session: string,
		open: readonly { readonly request: string; readonly raisedAt: number; readonly passed?: boolean }[],
	): void {
		const known = this.#of(session, 0);
		const fresh = open.filter(({ request, raisedAt }) => raisedAt >= this.#startedAt && !known.open.has(request));
		// Once passed it stays so: a worker started since hasn't seen what was written.
		known.passed = new Set(
			open
				.filter(({ request, passed }) => passed === true || known.passed.has(request))
				.map(({ request }) => request),
		);
		known.open = new Set(open.map(({ request }) => request));
		for (const { request } of fresh) known.raised.add(request);
		// Several raised at once are one thing to come and look at.
		if (fresh.length > 0) this.#tell({ event: "needs-you", session, name: known.name });
	}

	/** Every thing that waits for someone now. */
	things(waiting: readonly WaitingThing[]): void {
		const now = new Map<string, Map<string, string>>();
		// A plugin that is turned off takes its things' rows along: one that comes back as it was is no news.
		const same = new Set<string>();
		for (const { session, thing, name, touchedAt } of waiting) {
			const things = now.get(session) ?? new Map<string, string>();
			now.set(session, things.set(thing, name));
			if (this.#waited.get(thing) === touchedAt) same.add(thing);
			this.#waited.delete(thing);
			this.#waited.set(thing, touchedAt);
		}
		for (const thing of this.#waited.keys()) {
			if (this.#waited.size <= Math.max(MAX_KNOWN, waiting.length)) break;
			this.#waited.delete(thing);
		}
		for (const [session, known] of this.#known)
			if (known.things.size > 0 && !now.has(session)) known.things = new Map();
		for (const [session, things] of now) {
			const known = this.#of(session, 0);
			const fresh = [...things].filter(([thing]) => !known.things.has(thing) && !same.has(thing));
			known.things = things;
			if (!this.#thingsPrimed) continue;
			for (const [thing, name] of fresh) {
				// How the run under way, or one that just ended, came to its end.
				if (known.phase === "working" || known.pending !== undefined) known.raised.add(thing);
				this.#tell({ event: "needs-you", session, name: known.name, thing: name });
			}
		}
		this.#thingsPrimed = true;
	}

	/** Whether session `session` still waits for someone. */
	waiting(session: string): boolean {
		const known = this.#known.get(session);
		if (known === undefined) return false;
		return known.open.size > known.passed.size || known.things.size > 0 || known.phase === "needs-you";
	}

	/** The name of the thing session `session` waits with, unless an agent asks there too. */
	thingOf(session: string): string | undefined {
		const known = this.#known.get(session);
		if (known === undefined || known.open.size > known.passed.size) return undefined;
		return known.things.values().next().value;
	}

	/** What session `session` is called, as far as its row said. */
	nameOf(session: string): string | undefined {
		return this.#known.get(session)?.name;
	}

	/** Forgets what is pending. */
	close(): void {
		for (const known of this.#known.values()) clearTimeout(known.pending);
		this.#known.clear();
	}

	#of(session: string, answeredAt: number): Known {
		const found = this.#known.get(session);
		if (found !== undefined) return found;
		const known: Known = {
			name: undefined,
			phase: "rest",
			answered: Math.min(answeredAt, this.#startedAt),
			latest: answeredAt,
			pending: undefined,
			began: undefined,
			open: new Set(),
			passed: new Set(),
			things: new Map(),
			raised: new Set(),
		};
		this.#known.set(session, known);
		return known;
	}

	#row(row: SessionFacts): void {
		const seen = this.#known.has(row.session);
		const known = this.#of(row.session, row.answeredAt);
		known.name = row.name;
		known.latest = Math.max(known.latest, row.answeredAt);
		const phase = phaseOf(row);
		const before = known.phase;
		known.phase = phase;
		if (phase !== "rest" && phase !== before) {
			clearTimeout(known.pending);
			known.pending = undefined;
		}
		if (phase === "working") known.began ??= this.#primed ? Date.now() : Number.NaN;
		const news = seen || row.touchedAt >= this.#startedAt;
		switch (phase) {
			case "working":
				return;
			case "failed":
				if (before !== "failed" && news) this.#settle(known, row, "failed");
				return;
			case "needs-you":
				if (before !== "needs-you" && news && known.open.size === 0) {
					this.#tell({ event: "needs-you", session: row.session, name: row.name });
				}
				return;
			case "rest":
				// Stopped by a person: they know. Its answer so far is no news later either.
				if (row.run === "stopped") {
					clearTimeout(known.pending);
					known.pending = undefined;
					known.answered = known.latest;
					known.began = undefined;
					known.raised.clear();
				} else if (before === "failed") {
					clearTimeout(known.pending);
					known.pending = undefined;
				}
				if (row.run === "idle" && row.answeredAt > known.answered && known.pending === undefined) {
					this.#settle(known, row, "completed");
				}
		}
	}

	#settle(known: Known, row: SessionFacts, event: "completed" | "failed"): void {
		clearTimeout(known.pending);
		const ended = Date.now();
		known.pending = setTimeout(() => {
			known.pending = undefined;
			// Work that was never seen under way began and ended between two looks.
			const tookMs = known.began === undefined ? 0 : ended - known.began;
			known.began = undefined;
			known.answered = known.latest;
			// It ended its turn by asking: that was told, and is what matters. A question from an earlier run is not its end,
			// nor is one someone wrote to the agent after.
			const asked = [...known.raised].some(
				(id) => (known.open.has(id) && !known.passed.has(id)) || known.things.has(id),
			);
			known.raised.clear();
			if (event === "completed" && asked) return;
			this.#tell({
				event,
				session: row.session,
				name: known.name,
				...(event === "completed" && !Number.isNaN(tookMs) ? { tookMs } : {}),
			});
		}, this.#settleMs);
		known.pending.unref?.();
	}

	#prune(): void {
		if (this.#known.size <= MAX_KNOWN) return;
		for (const [session, known] of this.#known) {
			if (this.#known.size <= MAX_KNOWN) return;
			if (known.phase !== "rest" || known.pending !== undefined) continue;
			// Also a question someone has written past: forgotten, it would be told again.
			if (known.open.size === 0 && known.things.size === 0) this.#known.delete(session);
		}
	}
}

function phaseOf(row: SessionFacts): Known["phase"] {
	if (row.attention === "failed" || row.run === "failed") return "failed";
	if (row.attention === "needs-you") return "needs-you";
	if (row.attention === "working" || row.run === "busy") return "working";
	return "rest";
}
