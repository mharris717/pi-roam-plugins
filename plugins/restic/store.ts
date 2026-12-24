// The repositories' own data (`rcarmo.restic.store`), one document per repository. The password and storage
// credentials are in Pi's vault; only their token is here.

import {
	arr,
	type Ctx,
	type FacetHost,
	keyed,
	lit,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	DEFAULT_POLICY,
	DEFAULT_SCHEDULES,
	EMPTY_PLAN,
	MAX_RUNS,
	Plan,
	Policy,
	RepositoryId,
	Run,
	Schedules,
} from "./contract.ts";
import { resticPlugin } from "./plugin.ts";

/** `workspace`: where the machine was picked, and is reached from. */
const StoredConnection = obj({
	workspace: WorkspaceId,
	machine: MachineId,
	location: str(),
	repositoryId: str(),
	token: str(),
});
export type StoredConnection = Static<typeof StoredConnection>;

const Fired = obj({ backup: str(), forget: str(), check: str() });
export type Scheduled = keyof Static<typeof Fired>;
export const SCHEDULED = ["backup", "forget", "check"] as const satisfies readonly Scheduled[];

const Stored = obj({
	connection: union([StoredConnection, nul()]),
	policy: Policy,
	plan: Plan,
	schedules: Schedules,
	/** When each scheduled run last started, or was set: the next one is counted from there. */
	fired: Fired,
	/** Newest first; one still `running` that the service doesn't know was cut short by a stop. */
	runs: arr(Run),
});
export type StoredRepository = Static<typeof Stored>;

const initial = (): StoredRepository => ({
	connection: null,
	policy: DEFAULT_POLICY,
	plan: EMPTY_PLAN,
	schedules: DEFAULT_SCHEDULES,
	fired: { backup: "", forget: "", check: "" },
	runs: [],
});

const Repositories = resticPlugin.document("repositories", {
	schema: Stored,
	version: 1,
	keyed: true,
	persist: true,
	initial,
	checkpointWhen: () => true,
});

export const ResticStore = resticPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		repositories: keyed(Stored),
		/**
		 * Turns every schedule off unless the connection stays with its repository and machine: a cleanup set up for one
		 * repository must never run by itself on another.
		 */
		setConnection: method(obj({ repository: RepositoryId, connection: union([StoredConnection, nul()]) })),
		setPolicy: method(obj({ repository: RepositoryId, policy: Policy })),
		/** Counts the backup's schedule from `at` when the plan was empty: it was never due before. */
		setPlan: method(obj({ repository: RepositoryId, plan: Plan, at: str() })),
		/** Counts every schedule that changed from `at`. */
		setSchedules: method(obj({ repository: RepositoryId, schedules: Schedules, at: str() })),
		setFired: method(
			obj({
				repository: RepositoryId,
				scheduled: union([lit("backup"), lit("forget"), lit("check")]),
				at: str(),
			}),
		),
		/** Adds `run`, or replaces the one with its ID. */
		putRun: method(obj({ repository: RepositoryId, run: Run })),
		ids: method(obj({}), arr(RepositoryId)),
		read: method(obj({ repository: RepositoryId }), Stored),
		clear: method(obj({ repository: RepositoryId })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ResticStore, (_params, self) => {
		const repositories = self.document(Repositories);
		const write = async (
			repository: RepositoryId,
			ctx: Ctx<PiRoamPrincipal>,
			change: (draft: StoredRepository) => void,
		): Promise<null> => {
			await repositories.change(repository, change, ctx);
			return null;
		};
		return {
			repositories,
			setConnection: ({ repository, connection }, ctx) =>
				write(repository, ctx, (draft) => {
					const old = draft.connection;
					if (old?.repositoryId !== connection?.repositoryId || old?.machine !== connection?.machine)
						for (const each of SCHEDULED) draft.schedules[each].every = "off";
					draft.connection = connection;
				}),
			setPolicy: ({ repository, policy }, ctx) =>
				write(repository, ctx, (draft) => {
					draft.policy = policy;
				}),
			setPlan: ({ repository, plan, at }, ctx) =>
				write(repository, ctx, (draft) => {
					if (draft.plan.paths.length === 0) draft.fired.backup = at;
					draft.plan = plan;
				}),
			setSchedules: ({ repository, schedules, at }, ctx) =>
				write(repository, ctx, (draft) => {
					for (const each of SCHEDULED)
						if (JSON.stringify(draft.schedules[each]) !== JSON.stringify(schedules[each])) draft.fired[each] = at;
					draft.schedules = schedules;
				}),
			setFired: ({ repository, scheduled, at }, ctx) =>
				write(repository, ctx, (draft) => {
					draft.fired[scheduled] = at;
				}),
			putRun: ({ repository, run }, ctx) =>
				write(repository, ctx, (draft) => {
					const at = draft.runs.findIndex(({ id }) => id === run.id);
					draft.runs =
						at < 0
							? [run, ...draft.runs].slice(0, MAX_RUNS)
							: draft.runs.map((each, index) => (index === at ? run : each));
				}),
			ids: async (_args, ctx) => {
				const ids: RepositoryId[] = [];
				// The documents are keyed by their thing's ID (`repository` of every write).
				for await (const key of repositories.keys(ctx)) ids.push(key as RepositoryId);
				return ids;
			},
			read: async ({ repository }, ctx) => (await repositories.get(repository, ctx)) ?? initial(),
			clear: async ({ repository }, ctx) => {
				await repositories.retire(repository, ctx);
				return null;
			},
		};
	});
}
