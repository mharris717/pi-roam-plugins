// The repositories' own data (`rcarmo.restic.store`), one document per repository. The password and storage
// credentials are in Pi's vault; only their token is here.

import {
	arr,
	type FacetHost,
	keyed,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { DEFAULT_POLICY, Drill, MAX_DRILLS, Policy, RepositoryId } from "./contract.ts";
import { resticPlugin } from "./plugin.ts";

const StoredConnection = obj({ location: str(), repositoryId: str(), token: str() });
export type StoredConnection = Static<typeof StoredConnection>;

const Stored = obj({
	connection: union([StoredConnection, nul()]),
	policy: Policy,
	/** Newest first; one still `running` with no drill in memory was cut short by a stop. */
	drills: arr(Drill),
});
export type StoredRepository = Static<typeof Stored>;

const Repositories = resticPlugin.document("repositories", {
	schema: Stored,
	version: 1,
	keyed: true,
	persist: true,
	initial: (): StoredRepository => ({ connection: null, policy: DEFAULT_POLICY, drills: [] }),
	checkpointWhen: () => true,
});

export const ResticStore = resticPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		repositories: keyed(Stored),
		setConnection: method(obj({ repository: RepositoryId, connection: union([StoredConnection, nul()]) })),
		setPolicy: method(obj({ repository: RepositoryId, policy: Policy })),
		/** Adds `drill`, or replaces the one with its ID. */
		putDrill: method(obj({ repository: RepositoryId, drill: Drill })),
		clear: method(obj({ repository: RepositoryId })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ResticStore, (_params, self) => {
		const repositories = self.document(Repositories);
		return {
			repositories,
			setConnection: async ({ repository, connection }, ctx) => {
				await repositories.change(
					repository,
					(draft) => {
						draft.connection = connection;
					},
					ctx,
				);
				return null;
			},
			setPolicy: async ({ repository, policy }, ctx) => {
				await repositories.change(
					repository,
					(draft) => {
						draft.policy = policy;
					},
					ctx,
				);
				return null;
			},
			putDrill: async ({ repository, drill }, ctx) => {
				await repositories.change(
					repository,
					(draft) => {
						const at = draft.drills.findIndex(({ id }) => id === drill.id);
						draft.drills =
							at < 0
								? [drill, ...draft.drills].slice(0, MAX_DRILLS)
								: draft.drills.map((each, index) => (index === at ? drill : each));
					},
					ctx,
				);
				return null;
			},
			clear: async ({ repository }, ctx) => {
				await repositories.retire(repository, ctx);
				return null;
			},
		};
	});
}
