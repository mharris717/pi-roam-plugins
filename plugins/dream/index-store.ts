// The derived index over every Dream notes thing's Markdown (`dream/index.sqlite` in Pi Roam's data folder): a row per
// file with its revision, a row per passage, and an FTS5 table over the passages. Nothing here is the truth: a file that
// can't be opened or has another schema is thrown away and filled again from the notes.

import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Coverage } from "./contract.ts";
import { type Chunk, chunksOf, revisionOf } from "./notes.ts";

/** Raised with every change of the tables: an index of another one is made anew. */
const SCHEMA = 1;

export interface IndexedFile {
	readonly path: string;
	readonly revision: string;
	readonly size: number;
	readonly mtimeMs: number;
}

export interface Hit extends Chunk {
	readonly path: string;
	readonly revision: string;
}

export class NotesIndex {
	readonly #db: DatabaseSync;

	constructor(path: string) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		this.#db = openIndex(path);
		if (path !== ":memory:") chmodSync(path, 0o600);
	}

	close(): void {
		this.#db.close();
	}

	/**
	 * Starts on `root` (the machine and folder of the notes): what the index held of another root goes. Whether it was
	 * another.
	 */
	startAt(thing: string, root: string): boolean {
		const row = this.#db.prepare("SELECT root FROM roots WHERE thing = ?").get(thing) as { root: string } | undefined;
		if (row?.root === root) return false;
		this.#transaction(() => {
			this.#clear(thing);
			this.#db.prepare("INSERT INTO roots(thing, root) VALUES (?, ?)").run(thing, root);
		});
		return true;
	}

	/** Drops everything of `thing`. */
	forget(thing: string): void {
		this.#transaction(() => this.#clear(thing));
	}

	files(thing: string): IndexedFile[] {
		return this.#db
			.prepare("SELECT path, revision, size, mtime AS mtimeMs FROM files WHERE thing = ? ORDER BY path")
			.all(thing) as unknown as IndexedFile[];
	}

	/** Replaces the passages of one file with those of `text`; its revision. */
	put(thing: string, file: Omit<IndexedFile, "revision">, text: string): string {
		const revision = revisionOf(text);
		this.#transaction(() => {
			const known = this.#db
				.prepare("SELECT revision FROM files WHERE thing = ? AND path = ?")
				.get(thing, file.path) as { revision: string } | undefined;
			if (known?.revision !== revision) {
				this.#db.prepare("DELETE FROM passages WHERE thing = ? AND path = ?").run(thing, file.path);
				const insert = this.#db.prepare(
					"INSERT INTO passages(thing, path, start, end, heading, text) VALUES (?, ?, ?, ?, ?, ?)",
				);
				for (const { startLine, endLine, heading, text: passage } of chunksOf(text)) {
					insert.run(thing, file.path, startLine, endLine, heading, passage);
				}
			}
			this.#db
				.prepare(
					"INSERT INTO files(thing, path, revision, size, mtime) VALUES (?, ?, ?, ?, ?) " +
						"ON CONFLICT(thing, path) DO UPDATE SET revision = excluded.revision, size = excluded.size, mtime = excluded.mtime",
				)
				.run(thing, file.path, revision, file.size, file.mtimeMs);
		});
		return revision;
	}

	/** Forgets one file, gone from the folder. */
	remove(thing: string, path: string): void {
		this.#transaction(() => {
			this.#db.prepare("DELETE FROM passages WHERE thing = ? AND path = ?").run(thing, path);
			this.#db.prepare("DELETE FROM files WHERE thing = ? AND path = ?").run(thing, path);
		});
	}

	/** How much of the notes is indexed. */
	counts(thing: string): Pick<Coverage, "files" | "chunks" | "bytes"> {
		const files = this.#db
			.prepare("SELECT count(*) AS files, coalesce(sum(size), 0) AS bytes FROM files WHERE thing = ?")
			.get(thing) as { files: number; bytes: number };
		const passages = this.#db.prepare("SELECT count(*) AS chunks FROM passages WHERE thing = ?").get(thing) as {
			chunks: number;
		};
		return { files: files.files, bytes: files.bytes, chunks: passages.chunks };
	}

	/** The passages that match any word of `query`, the best first; none for a query without a word. */
	search(thing: string, query: string, limit: number): Hit[] {
		const match = matchOf(query);
		if (match === undefined) return [];
		return this.#db
			.prepare(
				`SELECT p.path, f.revision, p.start AS startLine, p.end AS endLine, p.heading, p.text
				FROM passages_fts JOIN passages p ON p.id = passages_fts.rowid
				JOIN files f ON f.thing = p.thing AND f.path = p.path
				WHERE passages_fts MATCH ? AND p.thing = ?
				ORDER BY bm25(passages_fts, 1.0, 4.0, 2.0), p.path, p.start LIMIT ?`,
			)
			.all(match, thing, limit) as unknown as Hit[];
	}

	#clear(thing: string): void {
		for (const table of ["passages", "files", "roots"]) {
			this.#db.prepare(`DELETE FROM ${table} WHERE thing = ?`).run(thing);
		}
	}

	#transaction(run: () => void): void {
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			run();
			this.#db.exec("COMMIT");
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}
}

/**
 * The FTS5 query of a person's or an agent's words: each word quoted, so none is an operator, and long ones as
 * prefixes, so "schedule" finds "schedules".
 */
export function matchOf(query: string): string | undefined {
	const words = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
	if (words.size === 0) return undefined;
	return [...words]
		.slice(0, 32)
		.map((word) => (word.length >= 4 ? `"${word}"*` : `"${word}"`))
		.join(" OR ");
}

function openIndex(path: string): DatabaseSync {
	try {
		return prepared(path);
	} catch (error) {
		if (path === ":memory:") throw error;
		// Damaged: it is derived, so it starts again from the notes.
		for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
		return prepared(path);
	}
}

function prepared(path: string): DatabaseSync {
	const db = new DatabaseSync(path);
	try {
		db.exec("PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
		const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
		if (version !== SCHEMA) {
			db.exec(`
				DROP TABLE IF EXISTS passages_fts;
				DROP TABLE IF EXISTS passages;
				DROP TABLE IF EXISTS files;
				DROP TABLE IF EXISTS roots;
				CREATE TABLE roots (thing TEXT PRIMARY KEY, root TEXT NOT NULL);
				CREATE TABLE files (
					thing TEXT NOT NULL,
					path TEXT NOT NULL,
					revision TEXT NOT NULL,
					size INTEGER NOT NULL,
					mtime REAL NOT NULL,
					PRIMARY KEY (thing, path)
				);
				CREATE TABLE passages (
					id INTEGER PRIMARY KEY,
					thing TEXT NOT NULL,
					path TEXT NOT NULL,
					start INTEGER NOT NULL,
					end INTEGER NOT NULL,
					heading TEXT NOT NULL,
					text TEXT NOT NULL
				);
				CREATE INDEX passages_of_file ON passages(thing, path);
				CREATE VIRTUAL TABLE passages_fts USING fts5(
					text, heading, path, content = 'passages', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2'
				);
				CREATE TRIGGER passages_added AFTER INSERT ON passages BEGIN
					INSERT INTO passages_fts(rowid, text, heading, path) VALUES (new.id, new.text, new.heading, new.path);
				END;
				CREATE TRIGGER passages_removed AFTER DELETE ON passages BEGIN
					INSERT INTO passages_fts(passages_fts, rowid, text, heading, path)
					VALUES ('delete', old.id, old.text, old.heading, old.path);
				END;
				PRAGMA user_version = ${SCHEMA};
			`);
		}
		// Reads a page of every table, so a damaged file is found now.
		db.prepare("SELECT count(*) FROM passages_fts").get();
		db.prepare("SELECT count(*) FROM files").get();
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}
