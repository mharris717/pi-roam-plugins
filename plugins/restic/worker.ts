// Worker facet for `rcarmo.restic`: the agents' tools for a repository. They read it, back up by its plan, check it, run
// restore drills and restore; only people connect one, change its plan, policy or schedules, or remove snapshots.

import { agentTool, arr, bool, defineFacet, obj, opt, str, Workspace } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	Comparison,
	Connection,
	DEFAULT_DRILL_MIB,
	DEFAULT_SAMPLE_FILES,
	DrillMiB,
	DrillScope,
	Listing,
	NextRuns,
	Overwrite,
	Plan,
	Policy,
	Progress,
	ReadPercent,
	RepositoryId,
	RepositoryKind,
	RetentionReport,
	Run,
	SnapshotRef,
	Snapshots,
} from "./contract.ts";

const FROM = `\`repository\` from ${agentTool(Workspace.name, "things")}`;
/** How many runs `status` answers. */
const RECENT = 20;
const Started = obj({ run: str() });
const SNAPSHOT = "A snapshot is its ID (8 characters or more) or `latest`.";

export default defineFacet((_host, self) => {
	thingTools(self, RepositoryKind, {
		description:
			"Restic repositories: browse encrypted backups, compare snapshots, check retention, back up, verify, run restore " +
			"drills and restore. Only a person can connect a repository, change what is backed up, or remove snapshots.",
		tools: () => [
			snapshots(),
			list(),
			diff(),
			retention(),
			backup(),
			check(),
			drill(),
			restore(),
			cancel(),
			status(),
		],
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
		subject: ({ path }) => ({ path: path ?? null }),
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

const STARTS = "Answers `{ run }` at once; `status` tells how it goes and ends.";

function backup() {
	return defineTool({
		name: "backup",
		description: `Starts a backup of what the repository's plan names, on its machine (${FROM}). ${STARTS}`,
		parameters: obj({ repository: RepositoryId }),
		structuredOutputSchema: Started,
		execute: async ({ repository }, _api, context) =>
			answered({
				run: await chord(
					async (ctx) => (await getThingWith(RepositoryKind, repository, "run", ctx)).backup({}, ctx),
					context,
				),
			}),
	});
}

function check() {
	return defineTool({
		name: "check",
		description:
			"Starts a check of a repository for errors. `percent` of the stored data is read back too; without it none is, " +
			`only the structure is checked (${FROM}). ${STARTS}`,
		parameters: obj({ repository: RepositoryId, percent: opt(ReadPercent) }),
		structuredOutputSchema: Started,
		execute: async ({ repository, percent }, _api, context) =>
			answered({
				run: await chord(
					async (ctx) =>
						(await getThingWith(RepositoryKind, repository, "run", ctx)).check({ percent: percent ?? 0 }, ctx),
					context,
				),
			}),
	});
}

function drill() {
	return defineTool({
		name: "drill",
		description:
			"Starts a restore drill: restores random files (`scope: { kind: 'sample', files }`) or one path (`scope: { kind: " +
			"'path', path }`) to a temporary folder on the machine, checks every file and deletes them. Without a scope, " +
			`${DEFAULT_SAMPLE_FILES} random files; without \`maxMiB\`, at most ${DEFAULT_DRILL_MIB} (${FROM}). ${SNAPSHOT} ` +
			STARTS,
		parameters: obj({
			repository: RepositoryId,
			snapshot: SnapshotRef,
			scope: opt(DrillScope),
			maxMiB: opt(DrillMiB),
		}),
		structuredOutputSchema: Started,
		execute: async ({ repository, snapshot, scope, maxMiB }, _api, context) =>
			answered({
				run: await chord(
					async (ctx) =>
						(await getThingWith(RepositoryKind, repository, "run", ctx)).drill(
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

function restore() {
	return defineTool({
		name: "restore",
		description:
			"Starts a restore of one file, or of what one folder holds, into the folder `target` on the repository's machine " +
			"(made when missing). Without `overwrite`, files already there are left alone; ask the person before you pass " +
			`another value (${FROM}). ${SNAPSHOT} ${STARTS}`,
		parameters: obj({
			repository: RepositoryId,
			snapshot: SnapshotRef,
			path: str({ min: 1, max: 4_096 }),
			target: str({ min: 1, max: 4_096 }),
			overwrite: opt(Overwrite),
		}),
		structuredOutputSchema: Started,
		subject: ({ path }) => ({ path: path ?? null }),
		execute: async ({ repository, overwrite, ...args }, _api, context) =>
			answered({
				run: await chord(
					async (ctx) =>
						(await getThingWith(RepositoryKind, repository, "recover", ctx)).restoreTo(
							{ ...args, overwrite: overwrite ?? "never" },
							ctx,
						),
					context,
				),
			}),
	});
}

function cancel() {
	return defineTool({
		name: "cancel",
		description: `Cancels the run under way (${FROM}).`,
		parameters: obj({ repository: RepositoryId }),
		structuredOutputSchema: obj({ cancelled: bool() }),
		execute: async ({ repository }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const running = await getThingWith(RepositoryKind, repository, "run", ctx);
					const cancelled = running.progress.value !== null;
					await running.cancelRun({}, ctx);
					return { cancelled };
				}, context),
			),
	});
}

function status() {
	return defineTool({
		name: "status",
		description:
			"Reads where a repository is, what is backed up to it, when the next scheduled runs are due, how the run under " +
			`way goes and the last ${RECENT} runs, the newest first. A drill that \`succeeded\` restored every file whole; one ` +
			`\`skipped\` proves nothing (${FROM}).`,
		parameters: obj({ repository: RepositoryId }),
		structuredOutputSchema: obj({
			connection: opt(Connection),
			plan: Plan,
			next: NextRuns,
			progress: opt(Progress),
			runs: arr(Run),
		}),
		replay: "safe",
		execute: async ({ repository }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const reading = await getThingWith(RepositoryKind, repository, "read", ctx);
					const connection = reading.connection.value;
					const progress = reading.progress.value;
					return {
						...(connection === null ? {} : { connection }),
						plan: reading.plan.value,
						next: reading.next.value,
						...(progress === null ? {} : { progress }),
						runs: reading.runs.value.slice(0, RECENT),
					};
				}, context),
			),
	});
}
