// Server facet for `rcarmo.restic`: serves the repository kind over its store, Pi's vault and the machines' `restic`.

import {
	type Caller,
	type Ctx,
	contribute,
	defineFacet,
	invalid,
	isFullPath,
	type PiRoamPrincipal,
	pathBelow,
	resolvedPath,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineHost,
	machineAnswer,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { hasKeepRule, type NextRuns, type RepositoryId, RepositoryKind, type Run } from "./contract.ts";
import { parseCredentials, parseLocation } from "./location.ts";
import { messages } from "./messages.ts";
import { resticPlugin } from "./plugin.ts";
import {
	type Access,
	checkRetention,
	diff,
	initialise,
	list,
	NO_REPOSITORY,
	ResticError,
	type RunOptions,
	refusal,
	repositoryId,
	snapshotPath,
	snapshots,
	stats,
} from "./restic.ts";
import { dueAt } from "./schedule.ts";
import { type Job, ResticService, type Secret } from "./service.ts";
import { ResticStore, type StoredConnection, type StoredRepository, serveStore } from "./store.ts";

/** A run started by `caller`. */
const CAUSE = { person: "person", agent: "agent", server: "schedule" } as const satisfies Record<
	Caller["kind"],
	Run["cause"]
>;

/** Opening a repository reads one small file. */
const CONNECT_TIMEOUT_SECONDS = 60;

/** Refuses a machine that `caller` may not use: Restic runs there as its user, with that user's files and keys. */
async function checkUse(
	workspace: WorkspaceId,
	machine: MachineId,
	caller: Caller,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	checkMachine(machine, caller, await machineAnswer(await ctx.get(Things, {}), workspace, machine, caller, ctx));
}

/** The folder `target` on `host`, its links resolved as far as it is there; never inside Pi's own data. */
async function restoreTarget(host: MachineHost, target: string, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	const wanted = target.trim();
	if (!wanted.startsWith("/") || !isFullPath(wanted))
		throw invalid("args", "restic: the target must be a full path", { message: messages.message("badTarget") });
	const missing: string[] = [];
	let there = resolvedPath("/", wanted) ?? wanted;
	for (;;) {
		const placed = await host.env.canonicalPath(there, ctx);
		if (placed.ok) {
			const folder = [placed.value.replace(/\/$/, ""), ...missing].join("/") || "/";
			if (host.hidden.some((hidden) => pathBelow(hidden, folder) !== undefined))
				throw invalid("args", "restic: the target is Pi's own data folder", {
					message: messages.message("targetHidden"),
				});
			return folder;
		}
		if (placed.error.code !== "not_found" || there === "/") throw placed.error;
		const cut = there.lastIndexOf("/");
		missing.unshift(there.slice(cut + 1));
		there = there.slice(0, cut) || "/";
	}
}

function nextRuns({ connection, plan, schedules, fired }: StoredRepository): NextRuns {
	const next = (each: "backup" | "forget" | "check") =>
		connection === null ? null : (dueAt(schedules[each], fired[each])?.toISOString() ?? null);
	return {
		backup: plan.paths.length === 0 ? null : next("backup"),
		forget: next("forget"),
		check: next("check"),
		timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
	};
}

export default defineFacet((host) => {
	let active: ResticService | undefined;
	const service = (): ResticService => {
		if (active === undefined) throw new Error("restic: the plugin is stopping");
		return active;
	};

	serveStore(host);

	contribute(host, resticPlugin.id("service"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const connections = self.registry(MachineConnections);
		self.open(
			async () => {
				const opened = new ResticService(runtime.value.host, () => connections.value);
				opened.start();
				active = opened;
				return opened;
			},
			async (opened) => {
				if (active === opened) active = undefined;
				await opened.close();
			},
		);
	});

	thingServer(host, RepositoryKind, {
		implement: ({ thing, workspace, caller, self }) => {
			const store = self.get(ResticStore, {});
			const secrets = self.get(Secrets, {});
			const stored = store.repositories.at(thing);
			const progress = self.writable(active?.progressOf(thing) ?? null);
			self.onLive(async (ctx) => {
				const update = () => progress.set(active?.progressOf(thing) ?? null);
				const stop = active?.onChange(update);
				update();
				await new Promise<void>((resolve) => {
					if (ctx.abortSignal?.aborted) resolve();
					else ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
				});
				stop?.();
			});

			const connected = (): StoredConnection => {
				const { connection } = stored.value;
				if (connection === null)
					throw invalid("args", "restic: the repository is not connected", {
						message: messages.message("notConnected"),
					});
				return connection;
			};

			/** Runs one read of the connected repository for a caller. */
			const reading = async <T>(ctx: Ctx<PiRoamPrincipal>, use: (options: RunOptions) => Promise<T>): Promise<T> => {
				const connection = connected();
				const access = await service().accessOf(thing, connection, ctx);
				const host = await service().reach(connection, ctx);
				try {
					return await service().read(host, connection.machine, access, ctx, use);
				} catch (error) {
					throw refusal(error);
				}
			};

			const start = (job: Job, ctx: Ctx<PiRoamPrincipal>): Promise<string> =>
				service().startRun(thing, job, CAUSE[caller.kind], ctx);

			const retire = async (old: StoredConnection | null, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
				if (old !== null) await secrets.remove({ thing, token: old.token }, ctx);
			};

			return {
				connection: () =>
					self.derive([stored], ([{ connection }]) =>
						connection === null
							? null
							: {
									machine: connection.machine,
									location: connection.location,
									repositoryId: connection.repositoryId,
								},
					),
				policy: () => self.derive([stored], ([{ policy }]) => policy),
				plan: () => self.derive([stored], ([{ plan }]) => plan),
				schedules: () => self.derive([stored], ([{ schedules }]) => schedules),
				next: () => self.derive([stored], ([value]) => nextRuns(value)),
				runs: () =>
					self.derive([stored, progress], ([{ connection, runs }, running]) =>
						runs
							.filter(({ repositoryId }) => repositoryId === connection?.repositoryId)
							.map(
								(run): Run =>
									run.outcome === "running" && running?.run !== run.id
										? { ...run, outcome: "interrupted" }
										: run,
							),
					),
				progress: () => self.derive([progress], ([value]) => value),

				snapshots: (_args, ctx) => reading(ctx, snapshots),
				list: ({ snapshot, path }, ctx) => reading(ctx, (options) => list(snapshot, path, options)),
				diff: ({ from, to }, ctx) => reading(ctx, (options) => diff(from, to, options)),
				checkRetention: (_args, ctx) => reading(ctx, (options) => checkRetention(stored.value.policy, options)),
				stats: (_args, ctx) => reading(ctx, stats),

				backup: (_args, ctx) => start({ kind: "backup" }, ctx),
				check: ({ percent }, ctx) => start({ kind: "check", percent }, ctx),
				drill: (request, ctx) => {
					if (request.scope.kind === "path") snapshotPath(request.scope.path);
					return start({ kind: "drill", ...request }, ctx);
				},
				restoreTo: async (request, ctx) => {
					const connection = connected();
					await checkUse(workspace, connection.machine, caller, ctx);
					const path = snapshotPath(request.path);
					const target = await restoreTarget(await service().reach(connection, ctx), request.target, ctx);
					return start({ kind: "restore", ...request, path, target }, ctx);
				},
				forget: async ({ due }, ctx) => {
					const { policy } = stored.value;
					const report = await reading(ctx, (options) => checkRetention(policy, options));
					if (report.due !== due)
						throw invalid("args", "restic: other snapshots are due than the report says", {
							message: messages.message("dueChanged"),
						});
					return start({ kind: "forget", policy }, ctx);
				},
				unlock: (_args, ctx) => start({ kind: "unlock" }, ctx),
				cancelRun: async () => {
					await service().cancel(thing);
					return null;
				},

				connect: async ({ machine, create, location, password, credentials }, ctx) => {
					await checkUse(workspace, machine, caller, ctx);
					const secret: Secret = { password, credentials: parseCredentials(credentials) };
					const access: Access = { location: parseLocation(location), ...secret };
					const host = await service().reach({ workspace, machine }, ctx);
					let id: string;
					try {
						id = await service().read(host, machine, access, ctx, (options) =>
							repositoryId({ ...options, timeoutSeconds: CONNECT_TIMEOUT_SECONDS }).catch(
								async (error: unknown) => {
									if (!create || !(error instanceof ResticError) || error.code !== NO_REPOSITORY) throw error;
									await initialise(options);
									return repositoryId(options);
								},
							),
						);
					} catch (error) {
						throw refusal(error);
					}
					const old = stored.value.connection;
					if (old !== null && (old.repositoryId !== id || old.machine !== machine)) await service().cancel(thing);
					const value = new TextEncoder().encode(JSON.stringify(secret));
					const token = await secrets.put({ thing, value }, ctx);
					try {
						const connection = { workspace, machine, location: access.location, repositoryId: id, token };
						await store.setConnection({ repository: thing, connection }, ctx);
					} catch (error) {
						await secrets.remove({ thing, token }, ctx).catch(() => {});
						throw error;
					}
					await retire(old, ctx);
					return null;
				},
				disconnect: async (_args, ctx) => {
					await service().cancel(thing);
					const old = stored.value.connection;
					await store.setConnection({ repository: thing, connection: null }, ctx);
					await retire(old, ctx);
					return null;
				},
				setPolicy: (policy, ctx) => store.setPolicy({ repository: thing, policy }, ctx),
				setPlan: async (plan, ctx) => {
					// A plan reads the machine's files as its user: also what the caller couldn't open there.
					await checkUse(workspace, connected().machine, caller, ctx);
					const relative = plan.paths.find((path) => !path.startsWith("/") || path.includes("\0"));
					if (relative !== undefined)
						throw invalid("args", `restic: ${relative} is not a full path`, {
							message: messages.message("badPlanPath", relative),
						});
					return store.setPlan({ repository: thing, plan, at: new Date().toISOString() }, ctx);
				},
				setSchedules: (schedules, ctx) => {
					connected();
					if (schedules.forget.every !== "off" && !hasKeepRule(stored.value.policy))
						throw invalid("args", "restic: the policy has no keep rule", {
							message: messages.message("noPolicy"),
						});
					return store.setSchedules({ repository: thing, schedules, at: new Date().toISOString() }, ctx);
				},
			};
		},
		deleted: async (thing: RepositoryId, ctx) => {
			// Waits for a run under way, so its result can't bring the document back.
			await active?.cancel(thing);
			await (await ctx.get(ResticStore, {})).clear({ repository: thing }, ctx);
		},
	});
});
