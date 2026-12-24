// Server facet for `rcarmo.usage`: serves the owner-only `UsageReports` contract behind the Usage app and the
// worker-only `SessionUsageFeed`, and names providers, workspaces and sessions from Pi Roam's own records.

import {
	allow,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	type Host,
	int,
	type PiRoamPrincipal,
	PluginError,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner, callerKey, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { LEDGER_SWITCHES, LedgerKind, SessionUsage, UsageReports } from "./contract.ts";
import { AgentLedger, SessionUsageFeed } from "./own.ts";
import { usagePlugin } from "./plugin.ts";
import { providerTypeNamed } from "./provider-names.ts";
import { type Directory, UsageService } from "./service.ts";
import type { Place } from "./store.ts";

/** The ledger tools' switches, a value per thing. */
const LedgerSwitches = usagePlugin.thingValue(LedgerKind, "switches", switchesValue(LEDGER_SWITCHES));

/** The root workspace's kind, by which `useNames` calls it Global. */
const PI_KIND = "pi.things.pi";

const AS_SERVER = callerKey({ kind: "server" });

function directoryOf(serverHost: Host<PiRoamPrincipal>): Directory {
	const asServer = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => serverHost.root(run, BACKGROUND_CONTEXT);
	return {
		providers: (ids) =>
			asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				return new Map(
					await Promise.all(
						ids.map(async (id) => {
							const type = providerTypeNamed(id);
							if (type !== undefined) return [id, type] as const;
							const thing = id as ThingId;
							const [kind, name] = await Promise.all([
								things.kindOf({ thing }, ctx),
								things.nameOf({ thing }, ctx),
							]);
							return [id, kind === null ? undefined : { kind, name: name ?? "" }] as const;
						}),
					),
				);
			}),
		sessions: (ids) =>
			asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				const root = await things.pi({}, ctx);
				// Sessions share the workspaces above them: ask for each once.
				const asked = new Map<
					string,
					Promise<{ kind: string; name: string; above: readonly WorkspaceId[] } | undefined>
				>();
				const place = (id: string) => {
					let answer = asked.get(id);
					if (answer === undefined) {
						const workspace = id as WorkspaceId;
						answer = things
							.answerOf({ workspace, thing: workspace, callerKey: AS_SERVER }, ctx)
							.then((found) =>
								found === null ? undefined : { kind: found.kind, name: found.name, above: found.above ?? [] },
							);
						asked.set(id, answer);
					}
					return answer;
				};
				return new Map(
					await Promise.all(
						ids.map(async (id) => {
							const session = await place(id);
							if (session === undefined) return [id, undefined] as const;
							// Pi Roam answers the nearest workspace first; a path starts at Global.
							const path = await Promise.all(
								session.above.toReversed().map(async (workspace): Promise<Place> => {
									const found = await place(workspace);
									// The root answers as any workspace; its kind is what the page calls Global by.
									const kind = (workspace as string) === (root as string) ? PI_KIND : (found?.kind ?? "");
									return { workspace, kind, name: found?.name ?? "" };
								}),
							);
							return [id, { name: session.name, path, exists: true }] as const;
						}),
					),
				);
			}),
	};
}

const ANNOUNCE_MS = 500;

/** The service's revision, followed once for every reader. */
const Revision = usagePlugin.local("revision", { version: 1, params: {}, members: { revision: int({ min: 0 }) } });

/** Admits a session's worker with its own session, from its principal and never from input. */
function ownWorker(_params: object, principal: PiRoamPrincipal) {
	return constant(
		principal.kind === "worker" ? allow({ session: principal.session }) : deny("usage: session workers only"),
	);
}

export default defineFacet((host) => {
	let active: UsageService | undefined;
	let failure: string | undefined;
	let revision = 0;
	const listeners = new Set<() => void>();

	// A busy Pi records many times a second: open pages hear of it once in a while, and always of the last change.
	let announcing: NodeJS.Timeout | undefined;
	const announce = () => {
		announcing ??= setTimeout(() => {
			announcing = undefined;
			revision += 1;
			for (const notify of listeners) notify();
		}, ANNOUNCE_MS).unref();
	};

	const service = (): UsageService => {
		if (active === undefined) {
			throw new PluginError(
				usagePlugin.id("not-ready"),
				failure ?? "Usage tracking is still starting. Try again in a moment.",
			);
		}
		return active;
	};

	contribute(host, usagePlugin.id("service"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.open(
			async () => {
				const { dataDir, host: serverHost } = runtime.value;
				failure = undefined;
				try {
					active = new UsageService({ dataDir, directory: directoryOf(serverHost), onChange: announce });
				} catch (error) {
					failure = `Usage can't be read: ${error instanceof Error ? error.message : String(error)}`;
					throw error;
				}
				return active;
			},
			async (opened) => {
				clearTimeout(announcing);
				announcing = undefined;
				if (active === opened) active = undefined;
				opened.close();
			},
		);
	});

	host.serve(Revision, (_params, self) => {
		const current = self.writable(revision);
		self.onLive(async (ctx) => {
			const update = () => current.set(revision);
			listeners.add(update);
			update();
			try {
				await new Promise<void>((resolve) => {
					if (ctx.abortSignal?.aborted) resolve();
					else ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
				});
			} finally {
				listeners.delete(update);
			}
		});
		return { revision: self.derive([current], ([value]) => value) };
	});

	host.serve(
		UsageReports,
		(_params, _principal, _admitted, self) => {
			const current = self.get(Revision, {}).revision;
			return {
				revision: self.derive([current], ([value]) => value),
				report: async ({ range }) => service().report(range),
				setBudget: async ({ monthly }) => {
					service().setBudget(monthly);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);

	host.serve(
		SessionUsage,
		({ session }, _principal, _admitted, self) => {
			const current = self.get(Revision, {}).revision;
			return {
				revision: self.derive([current], ([value]) => value),
				report: async ({ range }) => service().sessionReport(session, range),
			};
		},
		{
			// Whoever may open the session, for as long as they may: its footer shows them its cost already.
			admit: ({ session }, principal, self) => {
				if (principal.kind === "worker") return constant(deny("usage: people only"));
				if (principal.kind === "server") return constant(allow({}));
				const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
				return self.derive([answer], ([given]) =>
					given === null ? deny("usage: no access to this session") : allow({}),
				);
			},
		},
	);

	serveToolSwitches(host, LedgerKind, LEDGER_SWITCHES, LedgerSwitches);
	host.serve(
		AgentLedger,
		(_params, principal, { session }) => ({
			read: async ({ range, scope }, ctx) => {
				if (scope === "session") return service().ledger(range, async (id) => id === session);
				const things = await ctx.get(Things, {});
				const caller = callerKey(principal);
				// The agents' own access decides, as if they opened each session: one they can't see stays out of every sum.
				return service().ledger(range, async (id) => {
					if (id === session) return true;
					const workspace = id as WorkspaceId;
					return (await things.answerOf({ workspace, thing: workspace, callerKey: caller }, ctx)) !== null;
				});
			},
		}),
		{ admit: ownWorker },
	);

	host.serve(
		SessionUsageFeed,
		(_params, _principal, { session }) => ({
			record: async ({ opening, counters, rebills }) => {
				service().record(session, opening, counters, rebills);
				return null;
			},
		}),
		{ admit: ownWorker },
	);
});
