// Server facet for `rcarmo.restic`: serves the repository kind over its store, Pi's vault and the server's `restic`.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { type Drill, type RepositoryId, RepositoryKind } from "./contract.ts";
import { parseCredentials, parseLocation } from "./location.ts";
import { messages } from "./messages.ts";
import { resticPlugin } from "./plugin.ts";
import {
	type Access,
	checkRetention,
	diff,
	list,
	type RunOptions,
	refusal,
	repositoryId,
	snapshotPath,
	snapshots,
} from "./restic.ts";
import { ResticService } from "./service.ts";
import { ResticStore, type StoredConnection, serveStore } from "./store.ts";

type Secret = Pick<Access, "password" | "credentials">;

export default defineFacet((host) => {
	let active: ResticService | undefined;
	const service = (): ResticService => {
		if (active === undefined) throw new Error("restic: the plugin is stopping");
		return active;
	};

	serveStore(host);

	contribute(host, resticPlugin.id("service"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.open(
			async () => {
				const { dataDir, cacheDir } = runtime.value;
				const opened = new ResticService({ dataDir, cacheDir });
				await opened.start();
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
		implement: ({ thing, caller, self }) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(ResticStore, {});
			const secrets = self.get(Secrets, {});
			const stored = store.repositories.at(thing);
			const stage = self.writable(active?.stageOf(thing) ?? null);
			self.onLive(async (ctx) => {
				const update = () => stage.set(active?.stageOf(thing) ?? null);
				const stop = active?.onChange(update);
				update();
				await new Promise<void>((resolve) => {
					if (ctx.abortSignal?.aborted) resolve();
					else ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
				});
				stop?.();
			});

			const accessOf = async (connection: StoredConnection | null, ctx: Ctx<PiRoamPrincipal>): Promise<Access> => {
				if (connection === null)
					throw invalid("args", "restic: the repository is not connected", {
						message: messages.message("notConnected"),
					});
				const secret = await withSecret(
					secrets,
					{ thing, token: connection.token },
					(bytes) => JSON.parse(new TextDecoder().decode(bytes)) as Secret,
					ctx,
				);
				return { location: connection.location, ...secret };
			};

			/** Runs one read of the connected repository for a caller. */
			const reading = async <T>(ctx: Ctx<PiRoamPrincipal>, use: (options: RunOptions) => Promise<T>): Promise<T> => {
				const access = await accessOf(stored.value.connection, ctx);
				try {
					return await service().run(access, ctx.abortSignal, use);
				} catch (error) {
					throw refusal(error);
				}
			};

			/**
			 * Restic runs as the server's user, with its files, SSH keys and rclone remotes: which repository it opens is an
			 * owner's to say.
			 */
			const ownerOnly = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
				if (caller.kind === "person") {
					const key = callerKey({ kind: "person", person: caller.person, name: "" });
					if ((await ctx.get(OwnerAccess, { callerKey: key })).owner.value) return;
				}
				throw forbidden("restic: only an owner may connect a repository", {
					message: messages.message("ownerOnly"),
				});
			};

			const retire = async (old: StoredConnection | null, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
				if (old !== null) await secrets.remove({ thing, token: old.token }, ctx);
			};

			return {
				connection: () =>
					self.derive([stored], ([{ connection }]) =>
						connection === null ? null : { location: connection.location, repositoryId: connection.repositoryId },
					),
				policy: () => self.derive([stored], ([{ policy }]) => policy),
				drills: () =>
					self.derive([stored, stage], ([{ connection, drills }, running]) =>
						drills
							.filter(({ repositoryId }) => repositoryId === connection?.repositoryId)
							.map(
								(drill): Drill =>
									drill.outcome === "running" && running === null
										? { ...drill, outcome: "interrupted" }
										: drill,
							),
					),
				stage: () => self.derive([stage], ([value]) => value),

				snapshots: (_args, ctx) => reading(ctx, snapshots),
				list: ({ snapshot, path }, ctx) => reading(ctx, (options) => list(snapshot, path, options)),
				diff: ({ from, to }, ctx) => reading(ctx, (options) => diff(from, to, options)),
				checkRetention: (_args, ctx) => reading(ctx, (options) => checkRetention(stored.value.policy, options)),

				startDrill: async (request, ctx) => {
					if (request.scope.kind === "path") snapshotPath(request.scope.path);
					const { connection } = stored.value;
					const access = await accessOf(connection, ctx);
					const drill: Drill = {
						id: uuidv7(),
						repositoryId: connection?.repositoryId ?? "",
						snapshot: request.snapshot,
						scope: request.scope,
						startedAt: new Date().toISOString(),
						finishedAt: null,
						outcome: "running",
						expected: 0,
						verified: 0,
						bytes: 0,
						fingerprint: "",
						problem: "",
					};
					const serverHost = runtime.value.host;
					const recorded = Promise.withResolvers<void>();
					const started = service().startDrill(thing, access, request, async (result) => {
						await recorded.promise;
						const done = { ...drill, ...result, finishedAt: new Date().toISOString() };
						await serverHost.root(async (root) => {
							await (await root.get(ResticStore, {})).putDrill({ repository: thing, drill: done }, root);
						}, BACKGROUND_CONTEXT);
					});
					if (!started)
						throw invalid("args", "restic: a drill is already running", {
							message: messages.message("drillRunning"),
						});
					try {
						await store.putDrill({ repository: thing, drill }, ctx);
						recorded.resolve();
					} catch (error) {
						recorded.reject(error);
						void service().cancelDrill(thing);
						throw error;
					}
					return drill.id;
				},
				cancelDrill: async () => {
					await service().cancelDrill(thing);
					return null;
				},

				connect: async ({ location, password, credentials }, ctx) => {
					await ownerOnly(ctx);
					const secret: Secret = { password, credentials: parseCredentials(credentials) };
					const access: Access = { location: parseLocation(location), ...secret };
					let id: string;
					try {
						id = await service().run(access, ctx.abortSignal, repositoryId);
					} catch (error) {
						throw refusal(error);
					}
					const old = stored.value.connection;
					if (old !== null && old.repositoryId !== id) await service().cancelDrill(thing);
					const value = new TextEncoder().encode(JSON.stringify(secret));
					const token = await secrets.put({ thing, value }, ctx);
					try {
						const connection = { location: access.location, repositoryId: id, token };
						await store.setConnection({ repository: thing, connection }, ctx);
					} catch (error) {
						await secrets.remove({ thing, token }, ctx).catch(() => {});
						throw error;
					}
					await retire(old, ctx);
					return null;
				},
				disconnect: async (_args, ctx) => {
					await ownerOnly(ctx);
					await service().cancelDrill(thing);
					const old = stored.value.connection;
					await store.setConnection({ repository: thing, connection: null }, ctx);
					await retire(old, ctx);
					return null;
				},
				setPolicy: (policy, ctx) => store.setPolicy({ repository: thing, policy }, ctx),
			};
		},
		deleted: async (thing: RepositoryId, ctx) => {
			// Waits for a running drill, so its result can't bring the document back.
			await active?.cancelDrill(thing);
			await (await ctx.get(ResticStore, {})).clear({ repository: thing }, ctx);
		},
	});
});
