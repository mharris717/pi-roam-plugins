// What runs on the server for every repository: how many Restic processes at once, and the drills under way.

import { join } from "node:path";
import type { DrillRequest, DrillStage, RepositoryId } from "./contract.ts";
import { clearDrills, type DrillResult, runDrill } from "./drill.ts";
import { type Access, checkVersion, type RunOptions } from "./restic.ts";

/** Restic holds a repository's index in memory, so only a few run at once; the rest wait their turn. */
const MAX_PROCESSES = 4;

type Running = { stage: DrillStage; readonly abort: AbortController; readonly done: Promise<void> };

export class ResticService {
	readonly #cacheDir: string;
	readonly #drillDir: string;
	readonly #running = new Map<RepositoryId, Running>();
	readonly #listeners = new Set<() => void>();
	readonly #closed = new AbortController();
	readonly #waiting: (() => void)[] = [];
	#active = 0;
	#minor: Promise<number> | undefined;

	constructor(dirs: { readonly dataDir: string; readonly cacheDir: string }) {
		this.#cacheDir = join(dirs.cacheDir, "rcarmo.restic");
		// The data directory, not the system's temporary one: that is often small, or memory.
		this.#drillDir = join(dirs.dataDir, "rcarmo.restic-drills");
	}

	async start(): Promise<void> {
		await clearDrills(this.#drillDir);
	}

	/** Stops every drill and waits until its files are gone. */
	async close(): Promise<void> {
		this.#closed.abort();
		await Promise.all([...this.#running.values()].map(({ done }) => done));
	}

	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	stageOf(repository: RepositoryId): DrillStage | null {
		return this.#running.get(repository)?.stage ?? null;
	}

	/** Runs `use` once a place is free, with what a Restic command of `access` needs. */
	async run<T>(access: Access, signal: AbortSignal | undefined, use: (options: RunOptions) => Promise<T>): Promise<T> {
		await this.#take();
		try {
			const options = this.#options(access, signal);
			await this.#version(options);
			return await use(options);
		} finally {
			this.#give();
		}
	}

	/** Starts a drill unless one runs for `repository`; `finished` gets its result, whatever it is. */
	startDrill(
		repository: RepositoryId,
		access: Access,
		request: DrillRequest,
		finished: (result: DrillResult) => Promise<void>,
	): boolean {
		if (this.#running.has(repository)) return false;
		const abort = new AbortController();
		const settled = Promise.withResolvers<void>();
		const running: Running = { stage: "listing", abort, done: settled.promise };
		this.#running.set(repository, running);
		this.#changed();
		const drill = async () => {
			await this.#take();
			try {
				const options = this.#options(access, abort.signal);
				const minor = await this.#version(options);
				return await runDrill(request, this.#drillDir, minor, options, (stage) => {
					running.stage = stage;
					this.#changed();
				});
			} finally {
				this.#give();
			}
		};
		void drill()
			.catch(
				(error: unknown): DrillResult => ({
					outcome: abort.signal.aborted ? "cancelled" : "failed",
					snapshot: request.snapshot,
					expected: 0,
					verified: 0,
					bytes: 0,
					fingerprint: "",
					problem: error instanceof Error ? error.message : String(error),
				}),
			)
			.then(finished)
			// The server is closing, or the repository went: nobody is left to read the result.
			.catch(() => {})
			.finally(() => {
				this.#running.delete(repository);
				this.#changed();
				settled.resolve();
			});
		return true;
	}

	/** Cancels `repository`'s drill and waits until its files are gone. */
	async cancelDrill(repository: RepositoryId): Promise<void> {
		const running = this.#running.get(repository);
		running?.abort.abort();
		await running?.done;
	}

	#options(access: Access, signal: AbortSignal | undefined): RunOptions {
		const signals = signal === undefined ? [this.#closed.signal] : [this.#closed.signal, signal];
		return { access, cacheDir: this.#cacheDir, signal: AbortSignal.any(signals) };
	}

	/** Restic's minor version, asked once it answers; a failure is asked again, as Restic may be installed meanwhile. */
	#version(options: RunOptions): Promise<number> {
		this.#minor ??= checkVersion({ access: undefined, cacheDir: options.cacheDir }).catch((error: unknown) => {
			this.#minor = undefined;
			throw error;
		});
		return this.#minor;
	}

	async #take(): Promise<void> {
		if (this.#active >= MAX_PROCESSES) await new Promise<void>((resolve) => this.#waiting.push(resolve));
		else this.#active++;
	}

	/** Hands the place to the next in line, else frees it. */
	#give(): void {
		const next = this.#waiting.shift();
		if (next === undefined) this.#active--;
		else next();
	}

	#changed(): void {
		for (const listener of this.#listeners) listener();
	}
}
