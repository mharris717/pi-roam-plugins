// SQLite ledger for `rcarmo.usage`: daily token and cost sums per session, provider and model.
// Holds counts, costs, and the names of providers, workspaces and sessions; never conversation text.

import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { emptyTotals, type Rebill, TOTAL_FIELDS, type Totals } from "./contract.ts";
import type { Counter } from "./own.ts";

/** The `day` of usage that happened before tracking started. */
export const UNDATED = "";

const SCHEMA_VERSION = 1;
const COLUMNS = ["input", "output", "cache_read", "cache_write", "reasoning", "total", "cost"] as const;
const COLUMN_DEFS = COLUMNS.map((column) => `${column} REAL NOT NULL DEFAULT 0`).join(", ");
const SUMS = COLUMNS.map((column) => `sum(${column}) AS ${column}`).join(", ");

type NumberRow = Readonly<Record<(typeof COLUMNS)[number], number>>;

export interface Place {
	readonly workspace: string;
	/** Its kind: Pi Roam names some places by it (Global). */
	readonly kind: string;
	readonly name: string;
}

export interface SessionPlace {
	readonly name: string;
	/** The workspaces the session lives in, from Global down to its parent. */
	readonly path: readonly Place[];
	readonly exists: boolean;
}

export interface ProviderName {
	readonly kind: string;
	readonly name: string;
}

export interface GroupedRow {
	readonly session: string;
	readonly provider: string;
	readonly model: string;
	readonly totals: Totals;
}

function valuesOf(totals: Totals): number[] {
	return TOTAL_FIELDS.map((field) => totals[field]);
}

function totalsOf(row: NumberRow): Totals {
	const totals = emptyTotals();
	for (const [index, field] of TOTAL_FIELDS.entries()) totals[field] = Number(row[COLUMNS[index]!] ?? 0);
	return totals;
}

export class UsageStore {
	readonly db: DatabaseSync;

	constructor(path: string) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		this.db = new DatabaseSync(path);
		if (path !== ":memory:") chmodSync(path, 0o600);
		this.db.exec("PRAGMA journal_mode = DELETE; PRAGMA busy_timeout = 2000;");
		const { user_version: version } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
		if (version > SCHEMA_VERSION) {
			this.db.close();
			throw new Error(`The usage database is from a newer version of this plugin (schema ${version}).`);
		}
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS counters (
				session TEXT NOT NULL, id TEXT NOT NULL, day TEXT NOT NULL, ${COLUMN_DEFS},
				PRIMARY KEY (session, id)
			) WITHOUT ROWID;
			CREATE TABLE IF NOT EXISTS usage (
				day TEXT NOT NULL, session TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, ${COLUMN_DEFS},
				PRIMARY KEY (day, session, provider, model)
			) WITHOUT ROWID;
			CREATE TABLE IF NOT EXISTS providers (provider TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS sessions (
				session TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, present INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS rebills (
				session TEXT NOT NULL, id TEXT NOT NULL, day TEXT NOT NULL, at REAL NOT NULL,
				provider TEXT NOT NULL, model TEXT NOT NULL, tokens REAL NOT NULL, cost REAL NOT NULL,
				cause TEXT NOT NULL, gap REAL NOT NULL,
				PRIMARY KEY (session, id)
			) WITHOUT ROWID;
			PRAGMA user_version = ${SCHEMA_VERSION};
		`);
	}

	transaction<T>(run: () => T): T {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const out = run();
			this.db.exec("COMMIT");
			return out;
		} catch (error) {
			this.db.exec("ROLLBACK");
			throw error;
		}
	}

	state(key: string): string | undefined {
		const row = this.db.prepare("SELECT value FROM state WHERE key = ?").get(key) as { value: string } | undefined;
		return row?.value;
	}

	setState(key: string, value: string): void {
		this.db
			.prepare("INSERT INTO state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
			.run(key, value);
	}

	deleteState(key: string): void {
		this.db.prepare("DELETE FROM state WHERE key = ?").run(key);
	}

	/**
	 * Books what `counter` gained since it was last recorded; answers whether it gained anything. While a session runs
	 * the gain is today's. In an `opening` report it may be from any day since, so it goes on the days its answers were
	 * given. What no answer explains (a compaction, a tool) counts for today only if today is the only day it can be
	 * from: the counter was last recorded, or the session made, today.
	 */
	record(session: string, counter: Counter, at: { today: string; opening: boolean; madeOn: string }): boolean {
		const row = this.db.prepare("SELECT * FROM counters WHERE session = ? AND id = ?").get(session, counter.id) as
			| (NumberRow & { day: string })
			| undefined;
		const before = row === undefined ? emptyTotals() : totalsOf(row);
		const gained = emptyTotals();
		const next = emptyTotals();
		for (const field of TOTAL_FIELDS) {
			gained[field] = Math.max(0, counter.usage[field] - before[field]);
			next[field] = Math.max(counter.usage[field], before[field]);
		}
		if (!TOTAL_FIELDS.some((field) => gained[field] > 0)) return false;

		const lastKnown = row?.day ?? at.madeOn;
		const day = at.opening && lastKnown !== at.today ? UNDATED : at.today;
		const marks = COLUMNS.map(() => "?").join(", ");
		const book = this.db.prepare(
			`INSERT INTO usage VALUES (?, ?, ?, ?, ${marks}) ON CONFLICT DO UPDATE SET
			${COLUMNS.map((column) => `${column} = ${column} + excluded.${column}`).join(", ")}`,
		);
		const rest = { ...gained };
		if (at.opening) {
			// What was gained is the newest usage: take it from the newest days back, to the one last recorded on.
			const days = (counter.days ?? []).filter((dated) => dated.day >= (row?.day ?? UNDATED));
			for (const { day: on, usage } of days.toSorted((a, b) => (a.day < b.day ? 1 : -1))) {
				const taken = emptyTotals();
				for (const field of TOTAL_FIELDS) {
					taken[field] = Math.min(usage[field], rest[field]);
					rest[field] -= taken[field];
				}
				if (TOTAL_FIELDS.some((field) => taken[field] > 0)) {
					book.run(on, session, counter.provider, counter.model, ...valuesOf(taken));
				}
			}
		}
		// Sums of costs differ in their last digits: a trace is nothing left.
		if (TOTAL_FIELDS.some((field) => rest[field] > 1e-9)) {
			book.run(day, session, counter.provider, counter.model, ...valuesOf(rest));
		}
		this.db
			.prepare(
				`INSERT INTO counters VALUES (?, ?, ?, ${marks}) ON CONFLICT DO UPDATE SET day = excluded.day,
				${COLUMNS.map((column) => `${column} = excluded.${column}`).join(", ")}`,
			)
			.run(session, counter.id, at.today, ...valuesOf(next));
		return true;
	}

	/** Sums per session (or of `session` alone), provider and model from day `from` on; `undefined`: everything, the undated usage included. */
	grouped(from: string | undefined, session?: string): GroupedRow[] {
		const rows = this.db
			.prepare(
				`SELECT session, provider, model, ${SUMS} FROM usage WHERE day >= ? AND (? IS NULL OR session = ?)
				GROUP BY session, provider, model`,
			)
			.all(from ?? UNDATED, session ?? null, session ?? null) as (NumberRow & {
			session: string;
			provider: string;
			model: string;
		})[];
		return rows.map((row) => ({
			session: row.session,
			provider: row.provider,
			model: row.model,
			totals: totalsOf(row),
		}));
	}

	/** Cost and tokens per dated day from `from` on (`undefined`: every one), oldest first. */
	daily(from: string | undefined): { day: string; cost: number; tokens: number }[] {
		return this.db
			.prepare(
				"SELECT day, sum(cost) AS cost, sum(total) AS tokens FROM usage WHERE day >= ? AND day <> '' GROUP BY day ORDER BY day",
			)
			.all(from ?? UNDATED) as { day: string; cost: number; tokens: number }[];
	}

	/** Answers whether `rebill` was new. */
	recordRebill(session: string, rebill: Rebill, day: string): boolean {
		const { id, at, provider, model, tokens, cost, cause, gap } = rebill;
		const { changes } = this.db
			.prepare("INSERT INTO rebills VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
			.run(session, id, day, at, provider, model, tokens, cost, cause, gap);
		return Number(changes) > 0;
	}

	/** The misses (of `session` alone, if given) from day `from` on (`undefined`: every one), newest first. */
	rebills(from: string | undefined, session?: string): (Rebill & { readonly session: string })[] {
		return this.db
			.prepare(
				`SELECT session, id, at, provider, model, tokens, cost, cause, gap FROM rebills
				WHERE day >= ? AND (? IS NULL OR session = ?) ORDER BY at DESC`,
			)
			.all(from ?? UNDATED, session ?? null, session ?? null) as (Rebill & { session: string })[];
	}

	/** The first day with usage; `undefined` without any. */
	firstDay(): string | undefined {
		const row = this.db.prepare("SELECT min(day) AS day FROM usage WHERE day <> ''").get() as { day: string | null };
		return row.day ?? undefined;
	}

	/** Usage with no date, of one session or (`undefined`) of all. */
	undated(session?: string): Totals {
		const row = this.db
			.prepare(`SELECT ${SUMS} FROM usage WHERE day = '' AND (? IS NULL OR session = ?)`)
			.get(session ?? null, session ?? null) as unknown as NumberRow;
		return totalsOf(row);
	}

	saveProvider(provider: string, { kind, name }: ProviderName): void {
		this.db
			.prepare(
				"INSERT INTO providers VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET kind = excluded.kind, name = excluded.name",
			)
			.run(provider, kind, name);
	}

	provider(provider: string): ProviderName | undefined {
		return this.db.prepare("SELECT kind, name FROM providers WHERE provider = ?").get(provider) as
			| { kind: string; name: string }
			| undefined;
	}

	saveSession(session: string, { name, path, exists }: SessionPlace): void {
		this.db
			.prepare(
				`INSERT INTO sessions VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET
				name = excluded.name, path = excluded.path, present = excluded.present`,
			)
			.run(session, name, JSON.stringify(path), exists ? 1 : 0);
	}

	session(session: string): SessionPlace | undefined {
		const row = this.db.prepare("SELECT name, path, present FROM sessions WHERE session = ?").get(session) as
			| { name: string; path: string; present: number }
			| undefined;
		return row === undefined
			? undefined
			: { name: row.name, path: JSON.parse(row.path) as Place[], exists: row.present === 1 };
	}

	close(): void {
		this.db.close();
	}
}
