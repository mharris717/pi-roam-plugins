// SQLite persistence for `rcarmo.telemetry` (adapted from Kintsugi's `TokenTelemetryStore` under MIT license).
// Retains only token counts, estimated USD costs, provider slugs, and opaque deduplication keys; never conversation text.
// Every table has an explicit TTL and/or row/byte ceiling, and `auto_vacuum = INCREMENTAL` reclaims freed pages on disk.

import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	ACCOUNTING_FIELDS,
	assertValidTokenUsage,
	cacheUsageComplete,
	counterDelta,
	metricPoints,
	type TelemetryConfig,
	type TelemetryUsage,
	type TokenUsage,
} from "./contract.ts";

export const MAX_TELEMETRY_SPOOL_BYTES = 10 * 1024 * 1024;
export const MAX_TELEMETRY_SPOOL_AGE_MS = 7 * 24 * 60 * 60_000;
export const MAX_DEDUP_AGE_MS = 30 * 24 * 60 * 60_000;
export const MAX_PENDING_SERIES = 256;
export const MAX_SOURCE_ROWS = 2_000;
export const MAX_COUNTER_ROWS = 10_000;
export const MAX_EVENT_ROWS = 10_000;
export const MAX_PROVIDER_CACHE_ROWS = 512;
export const MAX_BATCHES_PER_SEND = 128;
export const MAX_SEND_BYTES = 4 * 1024 * 1024;

const INCREMENTAL_VACUUM_PAGES = 512;

export interface QueuedCarbonBatch {
	readonly id: number;
	readonly created: number;
	readonly payload: string;
}

export class TokenTelemetryStore {
	readonly db: DatabaseSync;
	#txDepth = 0;
	#needsReclaim = false;

	constructor(path: string) {
		if (path !== ":memory:") {
			mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		}
		this.db = new DatabaseSync(path);
		if (path !== ":memory:") {
			chmodSync(path, 0o600);
		}
		this.db.exec(`
			PRAGMA journal_mode = DELETE;
			PRAGMA busy_timeout = 2000;
		`);
		this.#ensureIncrementalAutoVacuum();
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS sources (source TEXT PRIMARY KEY, updated INTEGER NOT NULL);
			CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, usage TEXT NOT NULL, updated INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE IF NOT EXISTS counters (
				source TEXT NOT NULL,
				id TEXT NOT NULL,
				usage TEXT NOT NULL,
				updated INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY(source, id)
			);
			CREATE TABLE IF NOT EXISTS providers (thing TEXT PRIMARY KEY, slug TEXT NOT NULL, updated INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE IF NOT EXISTS pending (provider TEXT NOT NULL, model TEXT NOT NULL, usage TEXT NOT NULL, PRIMARY KEY(provider, model));
			CREATE TABLE IF NOT EXISTS batches (id INTEGER PRIMARY KEY, created INTEGER NOT NULL, payload TEXT NOT NULL);
		`);
		this.#migrateSchema();
		this.db.exec(`
			CREATE INDEX IF NOT EXISTS idx_sources_updated ON sources(updated);
			CREATE INDEX IF NOT EXISTS idx_counters_updated ON counters(updated);
			CREATE INDEX IF NOT EXISTS idx_events_updated ON events(updated);
			CREATE INDEX IF NOT EXISTS idx_providers_updated ON providers(updated);
		`);
	}

	#ensureIncrementalAutoVacuum(): void {
		const row = this.db.prepare("PRAGMA auto_vacuum").get() as { auto_vacuum?: number } | undefined;
		if (row?.auto_vacuum === 2) return;
		this.db.exec("PRAGMA auto_vacuum = INCREMENTAL");
		const tables = this.db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type = 'table'").get() as {
			count: number | bigint;
		};
		if (Number(tables.count) > 0) {
			// Existing DB created with `auto_vacuum = NONE`: rewrite header once so freed pages can be truncated.
			this.db.exec("VACUUM");
		}
	}

	#hasColumn(table: string, column: string): boolean {
		const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name?: string }[];
		return cols.some((col) => col.name === column);
	}

	#migrateSchema(): void {
		const now = Date.now();
		for (const table of ["events", "counters", "providers"] as const) {
			if (!this.#hasColumn(table, "updated")) {
				this.db.exec(`ALTER TABLE ${table} ADD COLUMN updated INTEGER NOT NULL DEFAULT 0`);
				this.db.prepare(`UPDATE ${table} SET updated = ? WHERE updated = 0`).run(now);
			}
		}
		// Migrate any legacy `state` keys (`source:<key>`) into the bounded `sources` table.
		const legacySources = this.db.prepare("SELECT key FROM state WHERE key LIKE 'source:%'").all() as {
			key: string;
		}[];
		if (legacySources.length > 0) {
			this.transaction(() => {
				const insert = this.db.prepare(
					"INSERT INTO sources(source, updated) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET updated = excluded.updated",
				);
				for (const { key } of legacySources) {
					insert.run(key.slice("source:".length), now);
				}
				this.db.exec("DELETE FROM state WHERE key LIKE 'source:%'");
			});
		}
	}

	#reclaimPages(pages = INCREMENTAL_VACUUM_PAGES): void {
		if (this.#txDepth > 0) {
			this.#needsReclaim = true;
			return;
		}
		this.#needsReclaim = false;
		this.db.exec(`PRAGMA incremental_vacuum(${Math.max(1, Math.trunc(pages))})`);
	}

	transaction<T>(run: () => T): T {
		if (this.#txDepth > 0) {
			const sp = `sp_${this.#txDepth}`;
			this.#txDepth += 1;
			this.db.exec(`SAVEPOINT ${sp}`);
			try {
				const out = run();
				this.db.exec(`RELEASE SAVEPOINT ${sp}`);
				return out;
			} catch (error) {
				this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
				this.db.exec(`RELEASE SAVEPOINT ${sp}`);
				throw error;
			} finally {
				this.#txDepth -= 1;
			}
		}
		this.#txDepth += 1;
		this.db.exec("BEGIN IMMEDIATE");
		let committed = false;
		try {
			const out = run();
			this.db.exec("COMMIT");
			committed = true;
			return out;
		} catch (error) {
			this.db.exec("ROLLBACK");
			this.#needsReclaim = false;
			throw error;
		} finally {
			this.#txDepth -= 1;
			if (committed && this.#needsReclaim) {
				this.#reclaimPages();
			}
		}
	}

	state(key: string): string | undefined {
		const row = this.db.prepare("SELECT value FROM state WHERE key = ?").get(key) as { value?: string } | undefined;
		return typeof row?.value === "string" ? row.value : undefined;
	}

	setState(key: string, value: string): void {
		this.db
			.prepare("INSERT INTO state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
			.run(key, value);
	}

	increment(key: string, amount = 1): void {
		this.setState(key, String(Number(this.state(key) ?? 0) + amount));
	}

	providerSlug(thing: string, now = Date.now()): string | undefined {
		const row = this.db.prepare("SELECT slug FROM providers WHERE thing = ?").get(thing) as
			| { slug?: string }
			| undefined;
		if (typeof row?.slug !== "string") return undefined;
		this.db.prepare("UPDATE providers SET updated = ? WHERE thing = ?").run(now, thing);
		return row.slug;
	}

	saveProviderSlug(thing: string, slug: string, now = Date.now()): void {
		this.db
			.prepare(
				"INSERT INTO providers(thing, slug, updated) VALUES (?, ?, ?) ON CONFLICT(thing) DO UPDATE SET slug = excluded.slug, updated = excluded.updated",
			)
			.run(thing, slug, now);
	}

	#parseUsage(text: string): TokenUsage {
		const parsed: unknown = JSON.parse(text);
		assertValidTokenUsage(parsed);
		return parsed;
	}

	#addPending(provider: string, model: string, usage: TokenUsage): void {
		assertValidTokenUsage(usage);
		if (!ACCOUNTING_FIELDS.some((field) => (usage[field] ?? 0) > 0)) return;
		const row = this.db.prepare("SELECT usage FROM pending WHERE provider = ? AND model = ?").get(provider, model) as
			| { usage?: string }
			| undefined;
		if (!row && this.pending() >= MAX_PENDING_SERIES) {
			throw new Error(
				`Token telemetry has ${MAX_PENDING_SERIES} pending provider/model series; waiting for the next bounded export batch.`,
			);
		}
		const previous = typeof row?.usage === "string" ? this.#parseUsage(row.usage) : undefined;
		const combined: {
			cache_complete?: boolean;
			input: number;
			output: number;
			cache_read?: number;
			cache_write?: number;
			reasoning?: number;
			cache_write_1h?: number;
			total: number;
			cost?: number;
		} = previous ? { ...previous } : { input: 0, output: 0, total: 0 };
		combined.cache_complete = (!previous || combined.cache_complete === true) && cacheUsageComplete(usage);
		for (const key of ACCOUNTING_FIELDS) {
			const val = usage[key];
			if (val !== undefined) {
				combined[key] = (combined[key] ?? 0) + val;
			}
		}
		assertValidTokenUsage(combined);
		this.db
			.prepare(
				"INSERT INTO pending VALUES (?, ?, ?) ON CONFLICT(provider, model) DO UPDATE SET usage = excluded.usage",
			)
			.run(provider, model, JSON.stringify(combined));
	}

	event(record: TelemetryUsage, now = Date.now()): void {
		const row = this.db.prepare("SELECT usage FROM events WHERE id = ?").get(record.id) as
			| { usage?: string }
			| undefined;
		const previous = typeof row?.usage === "string" ? this.#parseUsage(row.usage) : undefined;
		const delta = previous ? counterDelta(record.usage, previous) : record.usage;
		this.#addPending(record.provider, record.model, delta);

		// Keep maxima: a partial replay must never lower the deduplication baseline.
		const stored: Record<string, unknown> = previous ? { ...previous } : { ...record.usage };
		for (const key of ACCOUNTING_FIELDS) {
			const val = record.usage[key];
			if (val !== undefined) {
				const prevVal = typeof stored[key] === "number" ? stored[key] : 0;
				stored[key] = Math.max(prevVal, val);
			}
		}
		if (record.usage.cache_complete !== undefined) {
			stored.cache_complete = record.usage.cache_complete;
		} else {
			delete stored.cache_complete;
		}
		this.db
			.prepare(
				"INSERT INTO events(id, usage, updated) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET usage = excluded.usage, updated = excluded.updated",
			)
			.run(record.id, JSON.stringify(stored), now);
	}

	counter(source: string, record: TelemetryUsage, baseline = false, now = Date.now()): void {
		const row = this.db.prepare("SELECT usage FROM counters WHERE source = ? AND id = ?").get(source, record.id) as
			| { usage?: string }
			| undefined;
		const previous = typeof row?.usage === "string" ? this.#parseUsage(row.usage) : undefined;
		if (!baseline) {
			this.#addPending(
				record.provider,
				record.model,
				previous ? counterDelta(record.usage, previous) : record.usage,
			);
		}
		const stored: Record<string, unknown> = previous && !baseline ? { ...previous } : { ...record.usage };
		for (const key of ACCOUNTING_FIELDS) {
			const val = record.usage[key];
			if (val !== undefined) {
				const prevVal = typeof stored[key] === "number" ? stored[key] : 0;
				stored[key] = Math.max(prevVal, val);
			}
		}
		if (record.usage.cache_complete !== undefined) {
			stored.cache_complete = record.usage.cache_complete;
		} else {
			delete stored.cache_complete;
		}
		this.db
			.prepare(
				"INSERT INTO counters(source, id, usage, updated) VALUES (?, ?, ?, ?) ON CONFLICT(source, id) DO UPDATE SET usage = excluded.usage, updated = excluded.updated",
			)
			.run(source, record.id, JSON.stringify(stored), now);
	}

	hasSource(source: string): boolean {
		const row = this.db.prepare("SELECT 1 AS ok FROM sources WHERE source = ?").get(source) as
			| { ok?: number }
			| undefined;
		return row?.ok === 1;
	}

	markSource(source: string, now = Date.now()): void {
		this.db
			.prepare(
				"INSERT INTO sources(source, updated) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET updated = excluded.updated",
			)
			.run(source, now);
	}

	clearBaselines(): void {
		this.db.exec("DELETE FROM counters; DELETE FROM sources; DELETE FROM state WHERE key LIKE 'source:%'");
		this.#reclaimPages();
	}

	pending(): number {
		const row = this.db.prepare("SELECT count(*) AS count FROM pending").get() as { count: number | bigint };
		return Number(row.count);
	}

	batch(config: Pick<TelemetryConfig, "prefix" | "instance">, now: number): number {
		const rows = this.db.prepare("SELECT provider, model, usage FROM pending ORDER BY provider, model").all() as {
			provider: string;
			model: string;
			usage: string;
		}[];
		const points = metricPoints(
			config,
			rows.map((row) => ({
				provider: row.provider,
				model: row.model,
				usage: this.#parseUsage(row.usage),
			})),
			Math.floor(now / 1000),
		);
		if (points.length > 0) {
			const payload = points.map((point) => `${point.path} ${point.value} ${point.timestamp}\n`).join("");
			this.db.prepare("INSERT INTO batches(created, payload) VALUES (?, ?)").run(now, payload);
			this.db.exec("DELETE FROM pending");
			this.#needsReclaim = true;
		}
		this.setState("lastBatch", String(now));
		this.trim(now);
		return points.length;
	}

	trim(now: number): void {
		let deletedAny = false;

		// 1. Queued Carbon batches: 7-day TTL and 10 MiB total payload ceiling.
		const expiredBatches = Number(
			this.db.prepare("DELETE FROM batches WHERE created < ?").run(now - MAX_TELEMETRY_SPOOL_AGE_MS).changes,
		);
		if (expiredBatches > 0) {
			this.increment("droppedBatches", expiredBatches);
			deletedAny = true;
		}
		while (this.spoolBytes() > MAX_TELEMETRY_SPOOL_BYTES) {
			this.db.exec("DELETE FROM batches WHERE id = (SELECT min(id) FROM batches)");
			this.increment("droppedBatches");
			deletedAny = true;
		}

		// 2. Deduplication sources & counters: 30-day inactivity TTL + whole-source LRU caps.
		// Evicting a source as a unit ensures that if an idle session ever wakes up later,
		// `hasSource()` is false and all of its counters re-seed cleanly from `report.baseline`.
		const dedupCutoff = now - MAX_DEDUP_AGE_MS;
		const staleSources = this.db
			.prepare(
				`SELECT source FROM sources WHERE updated < ?
				 UNION
				 SELECT DISTINCT source FROM counters WHERE updated < ?`,
			)
			.all(dedupCutoff, dedupCutoff) as { source: string }[];
		if (staleSources.length > 0) {
			const delCounters = this.db.prepare("DELETE FROM counters WHERE source = ?");
			const delSource = this.db.prepare("DELETE FROM sources WHERE source = ?");
			for (const { source } of staleSources) {
				delCounters.run(source);
				delSource.run(source);
			}
			deletedAny = true;
		}

		const sourceCount = Number(
			(this.db.prepare("SELECT count(*) AS count FROM sources").get() as { count: number | bigint }).count,
		);
		if (sourceCount > MAX_SOURCE_ROWS) {
			const excess = sourceCount - MAX_SOURCE_ROWS;
			const victims = this.db
				.prepare("SELECT source FROM sources ORDER BY updated ASC, source ASC LIMIT ?")
				.all(excess) as { source: string }[];
			const delCounters = this.db.prepare("DELETE FROM counters WHERE source = ?");
			const delSource = this.db.prepare("DELETE FROM sources WHERE source = ?");
			for (const { source } of victims) {
				delCounters.run(source);
				delSource.run(source);
			}
			deletedAny = true;
		}

		while (
			Number((this.db.prepare("SELECT count(*) AS count FROM counters").get() as { count: number | bigint }).count) >
			MAX_COUNTER_ROWS
		) {
			const oldest = this.db
				.prepare("SELECT source FROM counters ORDER BY updated ASC, source ASC, id ASC LIMIT 1")
				.get() as { source?: string } | undefined;
			if (!oldest?.source) break;
			this.db.prepare("DELETE FROM counters WHERE source = ?").run(oldest.source);
			this.db.prepare("DELETE FROM sources WHERE source = ?").run(oldest.source);
			deletedAny = true;
		}

		// 3. Standalone `events` table: 30-day TTL + 10,000-row LRU ceiling.
		if (Number(this.db.prepare("DELETE FROM events WHERE updated < ?").run(dedupCutoff).changes) > 0) {
			deletedAny = true;
		}
		const eventCount = Number(
			(this.db.prepare("SELECT count(*) AS count FROM events").get() as { count: number | bigint }).count,
		);
		if (eventCount > MAX_EVENT_ROWS) {
			this.db
				.prepare("DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY updated ASC, id ASC LIMIT ?)")
				.run(eventCount - MAX_EVENT_ROWS);
			deletedAny = true;
		}

		// 4. Provider Thing -> slug cache: 30-day TTL + 512-row LRU ceiling.
		if (Number(this.db.prepare("DELETE FROM providers WHERE updated < ?").run(dedupCutoff).changes) > 0) {
			deletedAny = true;
		}
		const providerCount = Number(
			(this.db.prepare("SELECT count(*) AS count FROM providers").get() as { count: number | bigint }).count,
		);
		if (providerCount > MAX_PROVIDER_CACHE_ROWS) {
			this.db
				.prepare(
					"DELETE FROM providers WHERE thing IN (SELECT thing FROM providers ORDER BY updated ASC, thing ASC LIMIT ?)",
				)
				.run(providerCount - MAX_PROVIDER_CACHE_ROWS);
			deletedAny = true;
		}

		if (deletedAny) {
			this.#reclaimPages();
		}
	}

	spoolBytes(): number {
		const row = this.db
			.prepare("SELECT coalesce(sum(length(CAST(payload AS BLOB))), 0) AS bytes FROM batches")
			.get() as { bytes: number | bigint };
		return Number(row.bytes);
	}

	queued(): number {
		const row = this.db.prepare("SELECT count(*) AS count FROM batches").get() as { count: number | bigint };
		return Number(row.count);
	}

	nextBatch(): QueuedCarbonBatch | undefined {
		const row = this.db.prepare("SELECT id, created, payload FROM batches ORDER BY id LIMIT 1").get() as
			| { id: number | bigint; created: number | bigint; payload: string }
			| undefined;
		return row ? { id: Number(row.id), created: Number(row.created), payload: row.payload } : undefined;
	}

	nextBatches(): QueuedCarbonBatch[] {
		const rows = this.db.prepare("SELECT id, created, payload FROM batches ORDER BY id").all() as {
			id: number | bigint;
			created: number | bigint;
			payload: string;
		}[];
		const batches: QueuedCarbonBatch[] = [];
		let bytes = 0;
		for (const row of rows) {
			const size = Buffer.byteLength(row.payload);
			if (bytes + size > MAX_SEND_BYTES) break;
			batches.push({ id: Number(row.id), created: Number(row.created), payload: row.payload });
			bytes += size;
			if (batches.length === MAX_BATCHES_PER_SEND) break;
		}
		return batches;
	}

	delivered(id: number, now: number): void {
		const changes = Number(this.db.prepare("DELETE FROM batches WHERE id = ?").run(id).changes);
		this.setState("lastSuccess", String(now));
		this.setState("lastError", "");
		if (changes > 0) {
			this.#reclaimPages();
		}
	}

	discard(): void {
		const count = this.queued();
		this.db.exec("DELETE FROM batches; DELETE FROM pending");
		if (count > 0) this.increment("droppedBatches", count);
		this.setState("lastError", "");
		this.#reclaimPages();
	}

	close(): void {
		this.db.close();
	}
}
