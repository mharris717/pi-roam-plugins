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
	type PiRoamPrincipal,
	PluginError,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { UsageReports } from "./contract.ts";
import { SessionUsageFeed } from "./own.ts";
import { usagePlugin } from "./plugin.ts";
import { providerTypeNamed } from "./provider-names.ts";
import { type Directory, UsageService } from "./service.ts";
import type { Place } from "./store.ts";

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
									return { workspace, kind: found?.kind ?? "", name: found?.name ?? "" };
								}),
							);
							return [id, { name: session.name, path, exists: true }] as const;
						}),
					),
				);
			}),
	};
}

export default defineFacet((host) => {
	let active: UsageService | undefined;
	let revision = 0;
	const listeners = new Set<() => void>();

	const service = (): UsageService => {
		if (active === undefined) {
			throw new PluginError(usagePlugin.id("not-ready"), "Usage tracking is still starting. Try again in a moment.");
		}
		return active;
	};

	contribute(host, usagePlugin.id("service"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.open(
			async () => {
				const { dataDir, host: serverHost } = runtime.value;
				active = new UsageService({
					dataDir,
					directory: directoryOf(serverHost),
					onChange: () => {
						revision += 1;
						for (const notify of listeners) notify();
					},
				});
				return active;
			},
			async (opened) => {
				if (active === opened) active = undefined;
				opened.close();
			},
		);
	});

	host.serve(
		UsageReports,
		(_params, _principal, _admitted, self) => {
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
		SessionUsageFeed,
		(_params, _principal, { session }) => ({
			record: async ({ opening, counters }) => {
				service().record(session, opening, counters);
				return null;
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("usage: session workers only"),
				),
		},
	);
});
