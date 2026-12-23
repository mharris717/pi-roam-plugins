// Worker facet for `rcarmo.restic`: the agents' tools for a repository. They read it and run restore drills; only
// people connect one or change its policy.

import { agentTool, arr, defineFacet, obj, opt, str, Workspace } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	Comparison,
	Connection,
	DEFAULT_DRILL_MIB,
	DEFAULT_SAMPLE_FILES,
	Drill,
	DrillMiB,
	DrillScope,
	Listing,
	Policy,
	RepositoryId,
	RepositoryKind,
	RetentionReport,
	SnapshotRef,
	Snapshots,
} from "./contract.ts";

const FROM = `\`repository\` from ${agentTool(Workspace.name, "things")}`;
const SNAPSHOT = "A snapshot is its ID (8 characters or more) or `latest`.";

export default defineFacet((_host, self) => {
	thingTools(self, RepositoryKind, {
		description:
			"Restic repositories: browse encrypted backups, compare snapshots, check retention, and run restore drills. " +
			"Nothing here changes a repository.",
		tools: () => [snapshots(), list(), diff(), retention(), drill(), drills()],
	});
});

function snapshots() {
	return defineTool({
		name: "snapshots",
		description: `Lists a repository's snapshots, the newest first, and how many there are (${FROM}).`,
		parameters: obj({ repository: RepositoryId }),
		structuredOutputSchema: Snapshots,
		replay: "safe",
		execute: async ({ repository }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(RepositoryKind, repository, "read", ctx)).snapshots({}, ctx),
					context,
				),
			),
	});
}

function list() {
	return defineTool({
		name: "list",
		description: `Lists one folder of a snapshot by its absolute path; \`/\` is the top (${FROM}). ${SNAPSHOT}`,
		parameters: obj({ repository: RepositoryId, snapshot: SnapshotRef, path: str({ min: 1, max: 4_096 }) }),
		structuredOutputSchema: Listing,
		replay: "safe",
		execute: async ({ repository, ...args }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(RepositoryKind, repository, "read", ctx)).list(args, ctx),
					context,
				),
			),
	});
}

function diff() {
	return defineTool({
		name: "diff",
		description: `Compares two snapshots, \`from\` the older one: the files added, removed and changed (${FROM}). ${SNAPSHOT}`,
		parameters: obj({ repository: RepositoryId, from: SnapshotRef, to: SnapshotRef }),
		structuredOutputSchema: Comparison,
		replay: "safe",
		execute: async ({ repository, ...args }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(RepositoryKind, repository, "read", ctx)).diff(args, ctx),
					context,
				),
			),
	});
}

function retention() {
	return defineTool({
		name: "retention",
		description:
			"Checks a repository against its retention policy: per group, whether its newest snapshot is stale and what the " +
			`policy would keep and remove. Removes nothing (${FROM}).`,
		parameters: obj({ repository: RepositoryId }),
		structuredOutputSchema: obj({ policy: Policy, report: RetentionReport }),
		replay: "safe",
		execute: async ({ repository }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const reading = await getThingWith(RepositoryKind, repository, "read", ctx);
					return { policy: reading.policy.value, report: await reading.checkRetention({}, ctx) };
				}, context),
			),
	});
}

function drill() {
	return defineTool({
		name: "drill",
		description:
			"Starts a restore drill: restores random files (`scope: { kind: 'sample', files }`) or one path (`scope: { kind: " +
			"'path', path }`) to a temporary folder on the server, checks every file and deletes them. Without a scope, " +
			`${DEFAULT_SAMPLE_FILES} random files; without \`maxMiB\`, at most ${DEFAULT_DRILL_MIB}. Answers \`{ drill }\` at ` +
			`once; its result comes in \`drills\` (${FROM}). ${SNAPSHOT}`,
		parameters: obj({
			repository: RepositoryId,
			snapshot: SnapshotRef,
			scope: opt(DrillScope),
			maxMiB: opt(DrillMiB),
		}),
		structuredOutputSchema: obj({ drill: str() }),
		execute: async ({ repository, snapshot, scope, maxMiB }, _api, context) =>
			answered({
				drill: await chord(
					async (ctx) =>
						(await getThingWith(RepositoryKind, repository, "drill", ctx)).startDrill(
							{
								snapshot,
								scope: scope ?? { kind: "sample", files: DEFAULT_SAMPLE_FILES },
								maxMiB: maxMiB ?? DEFAULT_DRILL_MIB,
							},
							ctx,
						),
					context,
				),
			}),
	});
}

function drills() {
	return defineTool({
		name: "drills",
		description:
			"Reads a repository's restore drills, the newest first, and where it is. `passed` means every file came back " +
			`whole; \`skipped\` proves nothing (${FROM}).`,
		parameters: obj({ repository: RepositoryId }),
		structuredOutputSchema: obj({ connection: opt(Connection), drills: arr(Drill) }),
		replay: "safe",
		execute: async ({ repository }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const reading = await getThingWith(RepositoryKind, repository, "read", ctx);
					const connection = reading.connection.value;
					return { ...(connection === null ? {} : { connection }), drills: reading.drills.value };
				}, context),
			),
	});
}
