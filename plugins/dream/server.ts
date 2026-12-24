// Server facet for `rcarmo.dream`: the notes kind over its settings, the derived index and the Dream service, the
// nightly round, and the gate that keeps tools from Dream's own sessions.

import { join } from "node:path";
import {
	allow,
	type Caller,
	type Context,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	epochNow,
	epochOf,
	forbidden,
	NO_TIME,
	type PiRoamPrincipal,
	reportError,
	sessionOf,
	sleep,
	untilAborted,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { Location, LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { callerOf, ServerRuntime, serveSelections, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	placedLocation,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Config, DreamSessions, NEW_RECORD, Record, serveBook } from "./book.ts";
import { type Coverage, DEFAULT_DAYS, DEFAULT_NIGHTLY_AT, NotesKind, type Running } from "./contract.ts";
import { NotesIndex } from "./index-store.ts";
import { messages } from "./messages.ts";
import { nextSlot } from "./nightly.ts";
import { DreamGate } from "./own.ts";
import { dreamPlugin } from "./plugin.ts";
import { DreamService } from "./service.ts";
import { EveryNotes, SessionsBelow } from "./sessions.ts";

/** How often the nightly round looks for a Dream that is due. */
const ROUND_MS = 30 * 1000;

const DEFAULT_RESULTS = 8;

export default defineFacet((host) => {
	serveBook(host);
	serveSelections(host, [SessionsBelow, EveryNotes]);

	const opened = Promise.withResolvers<DreamService>();
	/** The service, once it is up; ends with `context` when that ends first. */
	const theService = (context: Context): Promise<DreamService> =>
		Promise.race([
			opened.promise,
			untilAborted(context).then((): never => {
				throw context.abortSignal?.reason;
			}),
		]);

	contribute(host, dreamPlugin.id("service"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const machines = self.registry(MachineConnections);
		self.onLive(async (ctx) => {
			const index = new NotesIndex(join(runtime.value.dataDir, "dream", "index.sqlite"));
			const service = new DreamService({ host: runtime.value.host, index, machines: () => machines.value }, ctx);
			try {
				opened.resolve(service);
				const once = async (what: string, act: (root: Ctx<PiRoamPrincipal>) => Promise<void>) => {
					try {
						await runtime.value.host.root(act, ctx);
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						reportError(`dream: ${what} failed`, error, ctx);
					}
				};
				await once("telling of interrupted Dreams", (root) => service.recover(root));
				await once("reading the notes", (root) => service.warm(root));
				while (ctx.abortSignal?.aborted !== true) {
					await once("the nightly round", (root) => service.round(new Date(), root));
					await sleep(ROUND_MS, ctx);
				}
			} catch (error) {
				if (ctx.abortSignal?.aborted !== true) throw error;
			} finally {
				index.close();
			}
		});
	});

	/** A folder as a person or server code gives it, placed on its machine: theirs to use there, readable, and not Pi's own. */
	const placed = async (
		workspace: WorkspaceId,
		{ machine, folder }: LocationInput,
		caller: Caller,
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<Location> => {
		checkMachine(machine, caller, await machineAnswer(await ctx.get(Things, {}), workspace, machine, caller, ctx));
		const location = await placedLocation(workspace, { machine, folder }, ctx);
		await (await theService(ctx)).checkFolder(workspace, location, ctx);
		return location;
	};

	thingServer(host, NotesKind, {
		values: [Config, Record],
		implement: ({ thing, workspace, caller, self }) => {
			const at = { notes: thing, workspace };
			const config = Config.at(self, thing);
			const record = Record.at(self, thing);
			const live = self.writable<{
				readonly coverage: Coverage;
				readonly running: Running | null;
				readonly map: string;
			}>({
				coverage: { files: 0, chunks: 0, bytes: 0, skipped: 0, checkedAt: NO_TIME, error: null },
				running: null,
				map: "",
			});
			self.onLive(async (ctx) => {
				const service = await theService(ctx);
				const show = () => {
					// Its last reader may have left while a Dream goes on.
					if (ctx.abortSignal?.aborted === true) return;
					live.set({
						coverage: service.coverage(thing),
						running: service.running(thing),
						map: service.map(thing),
					});
				};
				const end = service.listen(thing, show);
				try {
					show();
					// Files change without telling the server: whoever opens the notes sees the folder as it is.
					await service.sync(at, false, ctx).catch(() => ctx.abortSignal?.throwIfAborted());
					await untilAborted(ctx);
				} finally {
					end();
				}
			});
			return {
				config: () => config.value,
				map: () => self.derive([live], ([now]) => now.map),
				status: () =>
					self.derive([config.value, record.value, live], ([settings, { last, lastDreamAt, changes }, now]) => ({
						index: now.coverage,
						running: now.running,
						last,
						lastDreamAt,
						undoAt: changes?.at ?? NO_TIME,
						nextDreamAt: settings.nightly ? epochOf(nextSlot(new Date(), settings.nightlyAt)) : NO_TIME,
					})),
				query: async ({ query, limit }, ctx) => ({
					results: await (await theService(ctx)).query(at, query, limit ?? DEFAULT_RESULTS, ctx),
				}),
				get: async ({ chunkId }, ctx) => (await theService(ctx)).get(at, chunkId, ctx),
				dream: async ({ days }, ctx) => {
					// The Dream tick is people's alone.
					if (caller.kind !== "person") throw forbidden("dream: only a person starts a Dream");
					const service = await theService(ctx);
					await service.start(at, caller.person, "manual", days ?? config.value.value.days, ctx);
					return null;
				},
				stop: async (ctx) => {
					await (await theService(ctx)).stop(thing);
					return null;
				},
				undo: async (_args, ctx) => ({ kept: await (await theService(ctx)).undo(at, ctx) }),
				rebuild: async (ctx) => {
					await (await theService(ctx)).sync(at, true, ctx);
					return null;
				},
				configure: async ({ location, ...patch }, ctx) => {
					if (caller.kind !== "person") throw forbidden("dream: only a person changes the settings");
					const moved = location === undefined ? {} : { location: await placed(workspace, location, caller, ctx) };
					const before = config.value.value;
					const folderMoved =
						moved.location !== undefined &&
						(moved.location.machine !== before.location?.machine ||
							moved.location.folder !== before.location.folder);
					if (folderMoved) {
						(await theService(ctx)).checkIdle(thing);
						// The last Dream's backups are in the old folder: it can't be undone in the new one.
						await record.update((now) => ({ ...now, changes: null }), ctx);
					}
					const nightly = patch.nightly ?? before.nightly;
					const at = patch.nightlyAt ?? before.nightlyAt;
					// Whoever turns it on or moves it is the person it reads for, from the next slot on.
					if (nightly && (!before.nightly || at !== before.nightlyAt)) {
						const { person } = caller;
						await record.update((now) => ({ ...now, nightlyBy: person, nightlySince: epochNow() }), ctx);
					}
					await config.update((now) => ({ ...now, ...patch, ...moved }), ctx);
					if (location !== undefined) {
						await (await theService(ctx)).sync({ notes: thing, workspace }, false, ctx);
					}
					return null;
				},
			};
		},
		making: async ({ thing, workspace, input, by }, ctx) => {
			const caller = callerOf(by);
			const nightly = input.nightly ?? false;
			if (nightly && caller.kind !== "person") {
				throw forbidden("dream: a nightly Dream reads for a person", { message: messages.message("peopleOnly") });
			}
			const location = await placed(workspace, input.location, caller, ctx);
			const config = {
				location,
				nightly,
				nightlyAt: input.nightlyAt ?? DEFAULT_NIGHTLY_AT,
				days: input.days ?? DEFAULT_DAYS,
				model: input.model ?? null,
			};
			await Config.start(thing, config, ctx);
			if (caller.kind === "person" && nightly) {
				await Record.start(thing, { ...NEW_RECORD, nightlyBy: caller.person, nightlySince: epochNow() }, ctx);
			}
		},
		deleted: async (thing, ctx) => {
			(await theService(ctx)).forget(thing);
			await (await ctx.get(DreamSessions, {})).forgetNotes({ notes: thing }, ctx);
		},
		workspaceGone: async (workspace, ctx) => {
			await (await ctx.get(DreamSessions, {})).forgetSession({ session: sessionOf(workspace) }, ctx);
		},
	});

	host.serve(
		DreamGate,
		(_params, _principal, { session }, self) => {
			const sessions = self.get(DreamSessions, {});
			return { dreaming: (_args, ctx) => sessions.isDream({ session }, ctx) };
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("dream: a session's worker only"),
				),
		},
	);
});
