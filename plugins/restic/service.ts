// What runs on the server for every repository: how many Restic processes at once, the runs under way, and the runs
// their schedules start.

import {
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	type Host,
	invalid,
	type PiRoamPrincipal,
	uuidv7,
	withAbortSignal,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	type MachineHost,
	type MachineKeep,
	reachMachine,
	scratchRootOf,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import type { DrillRequest, Policy, Progress, RepositoryId, RestoreRequest, Run } from "./contract.ts";
import { clearDrill, runDrill } from "./drill.ts";
import { messages } from "./messages.ts";
import { type Access, checkVersion, ResticError, type RunOptions } from "./restic.ts";
import { type RunResult, runBackup, runCheck, runForget, runRestore, runUnlock, Skipped } from "./runs.ts";
import { dueAt } from "./schedule.ts";
import { ResticStore, SCHEDULED, type StoredConnection, type StoredRepository } from "./store.ts";

/** Restic holds a repository's index in memory, so only a few run at once; the rest wait their turn. */
const MAX_READS = 4;
/** Apart from the reads: a long backup never keeps anyone from browsing. */
const MAX_RUNS_AT_ONCE = 4;

/** How often the schedules are looked at. */
const TICK_MS = 20_000;

/** What a run does. */
export type Job =
	| { readonly kind: "backup" | "unlock" }
	/** The policy it was started with: one saved while it waits its turn could remove more. */
	| { readonly kind: "forget"; readonly policy: Policy }
	| { readonly kind: "check"; readonly percent: number }
	| ({ readonly kind: "drill" } & DrillRequest)
	| ({ readonly kind: "restore" } & RestoreRequest);

export type Secret = Pick<Access, "password" | "credentials">;

type Running = { progress: Progress; readonly cancel: () => void; readonly done: Promise<void> };

/** Places for work at once; a wait ends with its context. */
class Places {
	#free: number;
	readonly #waiting = new Set<() => void>();

	constructor(places: number) {
		this.#free = places;
	}

	async use<T>(context: Context, work: () => Promise<T>): Promise<T> {
		if (this.#free > 0) this.#free--;
		else await this.#turn(context.abortSignal);
		try {
			return await work();
		} finally {
			// Straight to the next in line, else free.
			const [next] = this.#waiting;
			if (next === undefined) this.#free++;
			else {
				this.#waiting.delete(next);
				next();
			}
		}
	}

	#turn(signal: AbortSignal | undefined): Promise<void> {
		return new Promise((resolve, reject) => {
			const onAbort = () => {
				this.#waiting.delete(next);
				reject(new ResticError(130, "cancelled", messages.message("cancelled")));
			};
			const next = () => {
				signal?.removeEventListener("abort", onAbort);
				resolve();
			};
			if (signal?.aborted) return onAbort();
			signal?.addEventListener("abort", onAbort, { once: true });
			this.#waiting.add(next);
		});
	}
}

const EMPTY_RUN = {
	snapshot: "",
	path: "",
	target: "",
	files: 0,
	totalFiles: 0,
	changed: 0,
	bytes: 0,
	stored: 0,
	percent: 0,
	removed: 0,
	fingerprint: "",
	problem: "",
} as const;

function newRun(job: Job, repositoryId: string, cause: Run["cause"]): Run {
	const about =
		job.kind === "drill"
			? { snapshot: job.snapshot, path: job.scope.kind === "path" ? job.scope.path : "" }
			: job.kind === "restore"
				? { snapshot: job.snapshot, path: job.path, target: job.target }
				: job.kind === "check"
					? { percent: job.percent }
					: {};
	return {
		...EMPTY_RUN,
		...about,
		id: uuidv7(),
		repositoryId,
		kind: job.kind,
		cause,
		startedAt: new Date().toISOString(),
		finishedAt: null,
		outcome: "running",
	};
}

/** Refuses a job the stored settings leave nothing for. */
function checkJob(job: Job, { connection, plan }: StoredRepository): StoredConnection {
	if (connection === null)
		throw invalid("args", "restic: the repository is not connected", { message: messages.message("notConnected") });
	if (job.kind === "backup" && plan.paths.length === 0)
		throw invalid("args", "restic: nothing to back up is set", { message: messages.message("noPlan") });
	return connection;
}

export class ResticService {
	readonly #host: Host<PiRoamPrincipal>;
	readonly #keep: () => MachineKeep;
	readonly #reads = new Places(MAX_READS);
	readonly #runs = new Places(MAX_RUNS_AT_ONCE);
	readonly #running = new Map<RepositoryId, Running>();
	readonly #listeners = new Set<() => void>();
	readonly #closed = new AbortController();
	readonly #context = withAbortSignal(this.#closed.signal, BACKGROUND_CONTEXT);
	/** Restic's minor version, by machine. */
	readonly #versions = new Map<string, number>();
	#timer: NodeJS.Timeout | undefined;
	#ticking: Promise<void> = Promise.resolve();

	/** `keep`: the machines' connections now. */
	constructor(host: Host<PiRoamPrincipal>, keep: () => MachineKeep) {
		this.#host = host;
		this.#keep = keep;
	}

	/** Ends what a stop cut short, starts what was missed meanwhile, then follows the schedules. */
	start(): void {
		const tick = () => {
			this.#ticking = this.#ticking.then(() => this.#tick(new Date())).catch(() => {});
		};
		this.#ticking = this.#recover().catch(() => {});
		tick();
		this.#timer = setInterval(tick, TICK_MS);
		this.#timer.unref();
	}

	/** Cancels every run and waits until its files are gone. */
	async close(): Promise<void> {
		clearInterval(this.#timer);
		this.#closed.abort();
		await this.#ticking;
		await Promise.all([...this.#running.values()].map(({ done }) => done));
	}

	onChange(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	progressOf(repository: RepositoryId): Progress | null {
		return this.#running.get(repository)?.progress ?? null;
	}

	/** The host of the machine `connection` names, reached again for each use. */
	async reach(
		{ workspace, machine }: Pick<StoredConnection, "workspace" | "machine">,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<MachineHost> {
		const host = await reachMachine(await ctx.get(Things, {}), this.#keep(), workspace, machine, ctx).catch(
			(error: unknown) => {
				ctx.abortSignal?.throwIfAborted();
				const why = error instanceof Error ? error.message : String(error);
				throw invalid("args", `restic: the machine can't be reached: ${why}`, {
					message: messages.message("machineUnreachable", why),
				});
			},
		);
		if (host === undefined)
			throw invalid("args", "restic: the machine is gone", { message: messages.message("machineGone") });
		if (host.platform !== "posix")
			throw invalid("args", "restic: Windows machines are not supported", {
				message: messages.message("noWindows"),
			});
		return host;
	}

	/** Runs `use` once a place is free, with what a Restic command of `access` on `machine` needs. */
	read<T>(
		host: MachineHost,
		machine: string,
		access: Access,
		context: Context,
		use: (options: RunOptions) => Promise<T>,
	): Promise<T> {
		return this.#reads.use(context, async () => {
			const options = { env: host.env, access, context };
			await this.#version(machine, options);
			return await use(options);
		});
	}

	/** What opens the repository of `connection`: its vault's secret beside its location. */
	async accessOf(repository: RepositoryId, connection: StoredConnection, ctx: Ctx<PiRoamPrincipal>): Promise<Access> {
		const secret = await withSecret(
			await ctx.get(Secrets, {}),
			{ thing: repository, token: connection.token },
			(bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Secret,
			ctx,
		);
		return { location: connection.location, ...secret };
	}

	/** Starts `job` unless a run of `repository` is under way, and answers its ID; the history gets its result. */
	async startRun(repository: RepositoryId, job: Job, cause: Run["cause"], ctx: Ctx<PiRoamPrincipal>): Promise<string> {
		const store = await ctx.get(ResticStore, {});
		const stored = await store.read({ repository }, ctx);
		const connection = checkJob(job, stored);
		if (this.#closed.signal.aborted) throw new Error("restic: the plugin is stopping");
		if (this.#running.has(repository))
			throw invalid("args", "restic: a run is already under way", { message: messages.message("busy") });

		const run = newRun(job, connection.repositoryId, cause);
		const { context, cancel } = withCancel(this.#context);
		const settled = Promise.withResolvers<void>();
		const running: Running = {
			progress: {
				run: run.id,
				kind: job.kind,
				phase: "waiting",
				percent: null,
				files: 0,
				totalFiles: 0,
				bytes: 0,
				totalBytes: 0,
				secondsLeft: null,
				current: "",
			},
			cancel: () => cancel(),
			done: settled.promise,
		};
		// Taken before the first wait: of two starts at once, one is refused.
		this.#running.set(repository, running);
		this.#changed();
		const end = () => {
			this.#running.delete(repository);
			this.#changed();
			settled.resolve();
		};
		try {
			await store.putRun({ repository, run }, ctx);
		} catch (error) {
			end();
			throw error;
		}
		void this.#carryOut(repository, job, stored, connection, context, (progress) => {
			running.progress = { ...running.progress, ...progress };
			this.#changed();
		})
			.then((result) => this.#record(repository, { ...run, ...result, finishedAt: new Date().toISOString() }))
			// The repository went meanwhile: nobody is left to read the result.
			.catch(() => {})
			.finally(end);
		return run.id;
	}

	/** Cancels `repository`'s run and waits until its files are gone. */
	async cancel(repository: RepositoryId): Promise<void> {
		const running = this.#running.get(repository);
		running?.cancel();
		await running?.done;
	}

	/** Starts every scheduled run that is due at `now`. One missed while the server was off runs once. */
	async #tick(now: Date): Promise<void> {
		await this.#asServer(async (root) => {
			const store = await root.get(ResticStore, {});
			for (const repository of await store.ids({}, root)) {
				if (this.#closed.signal.aborted) return;
				// One run at a time: what is due as well stays due, and is started once that one ends.
				if (this.#running.has(repository)) continue;
				const stored = await store.read({ repository }, root);
				if (stored.connection === null) continue;
				const due = SCHEDULED.find((each) => {
					if (each === "backup" && stored.plan.paths.length === 0) return false;
					const at = dueAt(stored.schedules[each], stored.fired[each]);
					return at !== undefined && at <= now;
				});
				if (due === undefined) continue;
				const job: Job =
					due === "check"
						? { kind: due, percent: stored.schedules.checkPercent }
						: due === "forget"
							? { kind: due, policy: stored.policy }
							: { kind: due };
				// One repository's failure keeps no other one waiting. Its mark comes first: a run that can't start is not
				// started again at every tick.
				await store
					.setFired({ repository, scheduled: due, at: now.toISOString() }, root)
					.then(() => this.startRun(repository, job, "schedule", root))
					.catch(() => {});
			}
		});
	}

	/** Does the work of `job`; never throws: whatever went wrong is the result. */
	async #carryOut(
		repository: RepositoryId,
		job: Job,
		{ plan }: StoredRepository,
		connection: StoredConnection,
		context: Context,
		onProgress: (progress: Partial<Progress>) => void,
	): Promise<RunResult> {
		try {
			return await this.#runs.use(context, async () => {
				const { host, access } = await this.#asServer(async (root) => ({
					host: await this.reach(connection, root),
					access: await this.accessOf(repository, connection, root),
				}));
				const options = { env: host.env, access, context };
				const minor = await this.#version(connection.machine, options);
				try {
					switch (job.kind) {
						case "backup":
							return await runBackup(plan, options, onProgress);
						case "check":
							return await runCheck(job.percent, options, onProgress);
						case "forget":
							return await runForget(job.policy, options, onProgress);
						case "restore":
							return await runRestore(job, options, onProgress);
						case "unlock":
							return await runUnlock(options);
						case "drill":
							return await runDrill(
								job,
								drillFolder(host, repository),
								minor,
								options,
								BACKGROUND_CONTEXT,
								onProgress,
							);
					}
				} finally {
					// A command that was stopped leaves its lock; Restic takes away those whose process is gone.
					if (context.abortSignal?.aborted && job.kind !== "unlock")
						await runUnlock({ ...options, context: BACKGROUND_CONTEXT, timeoutSeconds: 30 }).catch(() => {});
				}
			});
		} catch (error) {
			if (context.abortSignal?.aborted)
				return { outcome: this.#closed.signal.aborted ? "interrupted" : "cancelled" };
			const problem = error instanceof Error ? error.message : String(error);
			return { outcome: error instanceof Skipped ? "skipped" : "failed", problem };
		}
	}

	/** Ends the runs a crash left `running`, and what they left on their machines. */
	async #recover(): Promise<void> {
		await this.#asServer(async (root) => {
			const store = await root.get(ResticStore, {});
			for (const repository of await store.ids({}, root)) {
				const { connection, runs } = await store.read({ repository }, root);
				for (const run of runs) {
					if (run.outcome !== "running" || this.progressOf(repository)?.run === run.id) continue;
					await store.putRun({ repository, run: { ...run, outcome: "interrupted" } }, root);
					if (connection === null || connection.repositoryId !== run.repositoryId) continue;
					// The machine may be off: the next drill clears the folder, and the next run waits for a stale lock.
					await this.reach(connection, root)
						.then(async (host) => {
							if (run.kind === "drill") await clearDrill(host.env, drillFolder(host, repository), root);
							const access = await this.accessOf(repository, connection, root);
							await runUnlock({ env: host.env, access, context: this.#context, timeoutSeconds: 30 });
						})
						.catch(() => {});
				}
			}
		});
	}

	async #record(repository: RepositoryId, run: Run): Promise<void> {
		await this.#asServer(async (root) => {
			await (await root.get(ResticStore, {})).putRun({ repository, run }, root);
		});
	}

	#asServer<T>(use: (root: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.#host.root(use, BACKGROUND_CONTEXT);
	}

	/** Asked once per machine it answers on; a failure is asked again, as Restic may be installed meanwhile. */
	async #version(machine: string, options: RunOptions): Promise<number> {
		const known = this.#versions.get(machine);
		if (known !== undefined) return known;
		const minor = await checkVersion({ ...options, access: undefined });
		this.#versions.set(machine, minor);
		return minor;
	}

	#changed(): void {
		for (const listener of this.#listeners) listener();
	}
}

/** One folder per repository: a repository has one run at a time. */
function drillFolder(host: MachineHost, repository: RepositoryId): string {
	return `${scratchRootOf(host)}/rcarmo.restic-drills/${repository}`;
}
