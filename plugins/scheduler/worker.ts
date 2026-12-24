// The scheduler plugin on a session's worker: the scheduled task kind's tools for the agents, and the end of each
// scheduled prompt's run, told to the server. Each tool opens the task it acts on for its call, as the agents, and checks
// its tick then. What a prompt's run did is in the session's transcript; the server learns only how it ended.

import {
	type Admit,
	allow,
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	EpochMs,
	forbidden,
	idOf,
	int,
	lit,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	str,
	ThingPlace,
	ThingsList,
	union,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, drawnInput } from "@earendil-works/pi-roam/v1/harness";
import {
	ConversationBusy,
	type ConversationId,
	chord,
	defineExtension,
	GenerationTask,
	hook,
	InboxDoc,
	type RunEnd,
	type RunEndApi,
	WorkerBusy,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	HarnessPlugins,
	MAKER_NOTE,
	makeAsAgents,
	ROLE_FIX,
	SessionHarness,
	type SessionObjects,
	SessionSettings,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	FAILURES_MAX,
	type PromptData,
	type RunId,
	RunRow,
	ScheduledPrompt,
	ShownTask,
	TASK_FIELDS,
	TaskChange,
	TaskId,
	TaskKind,
} from "./contract.ts";
import { RunReports, WaitingPrompts } from "./own.ts";
import { schedulerPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	thingTools(self, TaskKind, {
		description: "Scheduled tasks: prompts sent to a session on a cron expression, an interval, or once.",
		instructions: INSTRUCTIONS,
		tools: ({ here }) => [list(), make(here), update(), pause(), resume(), runNow(), runs(), remove()],
	});
	host.serve(
		WaitingPrompts,
		(_params, _principal, _admitted, part) => {
			const harness = part.registry(SessionHarness);
			const settings = part.registry(SessionSettings);
			return {
				takeBack: async ({ run }, ctx) => {
					// Both come a moment after the worker's start.
					const open = (await until(harness, (now) => now !== undefined, ctx))!;
					const known = await until(settings, (now) => now?.known === true, ctx);
					// Prompts go to the main conversation.
					if (!known?.known) return false;
					const main = conversationId(known.main);
					const inbox = await open.durable.snapshot(InboxDoc, main, ctx);
					// Cast: an input's entry is stored as JSON, its kind always there.
					const waiting = inbox?.items.find(({ entry }) => runOf(entry as DrawnEntry) === run);
					return (
						waiting !== undefined && (await open.durable.abortSubmission(waiting.id, ctx, main)) === "aborted"
					);
				},
			};
		},
		{ admit: serverOnly },
	);
	contribute(host, schedulerPlugin.id("run-ends"), (part) => {
		let working = 0;
		const busy = part.writable(0);
		part.contribute(WorkerBusy, busy);
		const reports = part.get(RunReports, {});
		const harness = part.registry(SessionHarness);
		/** Runs `work` with the worker kept up; its trouble is reported as `what`. */
		const kept = async (what: string, work: () => Promise<void>) => {
			working += 1;
			busy.set(working);
			try {
				await work();
			} catch (error) {
				reportError(`scheduler: ${what}`, error, BACKGROUND_CONTEXT);
			} finally {
				working -= 1;
				busy.set(working);
			}
		};
		/**
		 * Starts on the scheduled prompts that wait behind a run of `id` that ended without an answer. A stop or a failure
		 * leaves them queued until the next input, which may be the task's own next one: both would run then.
		 */
		const goOn = async (id: ConversationId) => {
			const open = harness.value;
			if (open === undefined || open.closing) return;
			try {
				const conversation = await open.durable.conversation(id, BACKGROUND_CONTEXT);
				// The run that ended is under way until its hooks are done.
				await conversation?.waitForIdle(BACKGROUND_CONTEXT);
				const inbox = await open.durable.snapshot(InboxDoc, id, BACKGROUND_CONTEXT);
				if (inbox?.items.some((item) => item.entry?.kind === ScheduledPrompt.kind))
					await conversation?.submit({ type: "continue" }, BACKGROUND_CONTEXT);
			} catch (error) {
				// Another input came first, and took them along; or the session's work ended.
				if (!(error instanceof ConversationBusy) && !open.closing) throw error;
			}
		};
		/** Tells the server how the runs `end` holds ended; the worker stays up for it. */
		const tell = async (end: RunEnd, api: RunEndApi) => {
			const ids = await scheduledIn(end, api);
			if (ids.length === 0) return;
			const status = end.kind === "answered" ? "done" : end.reason === "aborted" ? "stopped" : "failed";
			// Untold, the server finds the session idle in a while and settles the run as unknown.
			await kept("a run's end was not told to the server", async () => {
				for (const run of ids) await reports.ended({ run, status }, BACKGROUND_CONTEXT);
			});
		};
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: schedulerPlugin.id("run-ends"),
				hooks: [
					hook(GenerationTask, {
						onRunEnd: (end, api) => {
							if (end.kind === "unanswered")
								void kept("going on with a waiting prompt", () => goOn(api.conversationId));
							return tell(end, api);
						},
					}),
				],
			}),
		]);
	});
});

/** The server decides whose prompts are taken back. */
const serverOnly: Admit<typeof WaitingPrompts, PiRoamPrincipal> = (_params, principal) =>
	constant(principal.kind === "server" ? allow({}) : deny("scheduler: only the server takes prompts back"));

type DrawnEntry = Parameters<typeof drawnInput>[0];

/** The run whose prompt `entry` holds; `undefined`: it holds none. */
function runOf(entry: DrawnEntry): RunId | undefined {
	if (entry?.kind !== ScheduledPrompt.kind) return undefined;
	// Cast: only the scheduler's server places this kind, always with `PromptData`.
	return (drawnInput(entry)?.data as PromptData | undefined)?.run;
}

/** How many entries of a run one read takes. */
const ENTRIES_PAGE = 100;

/** The scheduled runs whose prompts run `end` took in: a session at work takes several at once. */
async function scheduledIn(end: RunEnd, api: RunEndApi): Promise<readonly RunId[]> {
	if (end.first === undefined) return [];
	const range = { minEntryId: end.first, ...(end.last === undefined ? {} : { maxEntryId: end.last }) };
	const found: RunId[] = [];
	let cursor: Parameters<RunEndApi["entries"]>[2];
	do {
		const page = await api.entries(range, ENTRIES_PAGE, cursor, BACKGROUND_CONTEXT);
		for (const entry of page.items) {
			const run = runOf(entry);
			if (run !== undefined) found.push(run);
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return found;
}

/** Where a task's id comes from, as the tools' descriptions say it. */
const TASK_FROM = "`task` from list, or a make's answer";

/** How to use the tools, on demand (`api("rcarmo__scheduler__task")`). */
const INSTRUCTIONS = [
	"A task sends one prompt to one session's main agent whenever its schedule says so; the agent there reads it as an " +
		'input from the scheduler (`<sender kind="plugin">`), and answers in that session. It carries nothing else: write ' +
		"the prompt so it can be followed on its own, months from now, and say when to stay silent.",
	'`schedule` is one of: `{ kind: "cron", expression: "30 9 * * mon-fri" }` (five fields: minute, hour, day of month, ' +
		'month, day of week; or @hourly, @daily, @weekly, @monthly, @yearly), `{ kind: "every", minutes: 45 }` (counted ' +
		'from when it was set or resumed), `{ kind: "once", at: "2027-01-31T09:00" }` (in `timezone` unless it has an ' +
		"offset or Z; or `+45m`, `+2h`, `+3d`: so long from now). `timezone` is an IANA name (Europe/Lisbon). Ask the person for theirs when you don't know it.",
	'`quietHours` (`{ from: "22:00", to: "07:00", mode: "defer" }`, in `timezone`) puts a run due then off to their end ' +
		"(`defer`: one run, however many came due) or passes it over (`skip`).",
	"`model` runs the prompt on another model: the session's main agent is switched to it once nothing runs there, and " +
		"back afterwards. It needs the right to change that session's model. Leave it out unless asked.",
	"`muted` keeps the schedule and logs each occurrence without sending it. pause stops the schedule; resume starts it " +
		"from now. run_now sends at once, whatever the schedule, and refuses while a run is under way.",
	"A session at work on a scheduled run may not make tasks: it can change the ones there are. A task stops by itself " +
		"(`stopped`) once its one time has passed, its session or its model is gone, its maker may no longer send there or change its model, or " +
		`${FAILURES_MAX} runs in a row failed; resume it once that is put right.`,
	"You may schedule prompts for your own session (the default), and for another only where you are Admin; run, " +
		"pause and resume follow the same rule, but you may pause any task you may edit. The task " +
		"itself is a thing: made in your session by default, so it goes when the session is removed.",
	"A run ends `done` (answered), `failed`, `stopped`, `skipped` (not sent: `reason` says why) or `uncertain`: whether it " +
		"arrived or finished is unknown (the server or the session's worker stopped meanwhile). An uncertain run is never " +
		"sent again by itself: look in the session before you run it now.",
].join("\n");

/** A task as `list` answers it: its id, its name, the place it lives at when that is above, and its state. */
const ListedTask = obj({ task: TaskId, name: str(), from: opt(WorkspaceId), state: ShownTask });

/** `list`: the tasks in the session or at a place, and those from above it. */
function list() {
	return defineTool({
		name: "list",
		description:
			`Lists the scheduled tasks in your session, or in a place (${WORKSPACE_FROM}), and those from above it ` +
			"(`from`: the place they live at), each with its schedule and its next run (`nextAt`, epoch milliseconds; " +
			"`state` null: you may not read it, or not open the session it sends to).",
		parameters: obj({ workspace: opt(WorkspaceId) }),
		structuredOutputSchema: obj({ tasks: arr(ListedTask) }),
		replay: "safe",
		execute: async ({ workspace }, _api, context) =>
			answered({
				tasks: await chord(async (ctx) => {
					const at = workspace ?? ownSession(ctx);
					const things = await ctx.get(ThingsList, { workspace: at, kind: TaskKind.name, from: "" });
					const listed = await things.list.watch(ctx);
					await listed.stop();
					const tasks = [];
					for (const row of listed.value.rows) {
						const task = idOf(TaskKind, row);
						if (task === undefined || row.hidden) continue;
						const state = row.letIn ? await stateAt(at, task, ctx) : null;
						tasks.push({ task, name: row.name, ...(row.from === null ? {} : { from: row.from }), state });
					}
					return tasks;
				}, context),
			}),
	});
}

/** Task `task`'s state as the agents read it at `at`; `null` without Read. */
async function stateAt(at: WorkspaceId, task: TaskId, ctx: Ctx<PiRoamPrincipal>): Promise<ShownTask> {
	const read = withTicks(await ctx.get(TaskKind.contract, { workspace: at, thing: task }), "read");
	if (read === undefined) return null;
	const state = await read.task.watch(ctx);
	await state.stop();
	return state.value;
}

/** `make`: a task in the session or at a place, for this session unless another is named. */
function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			"Makes a scheduled task, such as a reminder: `prompt` sent to `session` (your own when left out) on `schedule` in `timezone`, once or every day or week " +
			'(read this namespace\'s instructions first: `api("rcarmo__scheduler__task")`). It lives in your session, or in ' +
			`a place (${WORKSPACE_FROM}). Answers \`{ task }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			session: opt(SessionId),
			...TASK_FIELDS,
		}),
		structuredOutputSchema: obj({ task: TaskId }),
		subject: ({ name }) => ({ name: name ?? null }),
		execute: async ({ workspace, name, session, ...input }, _api, context) =>
			answered({
				task: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							workspace,
							TaskKind,
							{ name, input: { ...input, session: session ?? ownSession(ctx) } },
							ctx,
						),
					context,
				),
			}),
	});
}

/** `update`: what a task sends, where and when. */
function update() {
	return defineTool({
		name: "update",
		description:
			`Changes a task (${TASK_FROM}): what is left out stays; \`quietHours\` or \`model\` null takes it away. You ` +
			"answer for it from then on: you must be allowed to send to its session.",
		parameters: obj({ task: TaskId, change: TaskChange }),
		structuredOutputSchema: obj({ updated: lit(true) }),
		execute: async ({ task, change }, _api, context) => {
			await chord(async (ctx) => (await getThingWith(TaskKind, task, "edit", ctx)).update(change, ctx), context);
			return answered({ updated: true as const });
		},
	});
}

/** `pause`: nothing more is due. */
function pause() {
	return defineTool({
		name: "pause",
		description: `Pauses a task (${TASK_FROM}): nothing more is due, and a run still waiting to be sent is skipped.`,
		parameters: obj({ task: TaskId }),
		structuredOutputSchema: obj({ paused: lit(true) }),
		execute: async ({ task }, _api, context) => {
			await chord(async (ctx) => (await getThingWith(TaskKind, task, "run", ctx)).pause(ctx), context);
			return answered({ paused: true as const });
		},
	});
}

/** `resume`: due again from now. */
function resume() {
	return defineTool({
		name: "resume",
		description: `Resumes a paused or stopped task (${TASK_FROM}) from now; what it missed meanwhile isn't run.`,
		parameters: obj({ task: TaskId }),
		structuredOutputSchema: obj({ nextAt: union([EpochMs, nul()]) }),
		execute: async ({ task }, _api, context) =>
			answered({
				nextAt: await chord(async (ctx) => {
					const held = await getThingWith(TaskKind, task, "run", ctx);
					await held.resume(ctx);
					const state = await held.task.watch(ctx);
					await state.stop();
					return state.value?.nextAt ?? null;
				}, context),
			}),
	});
}

/** `run-now`: a run by hand. */
function runNow() {
	return defineTool({
		name: "run-now",
		description:
			`Runs a task (${TASK_FROM}) now, also while it is paused, muted or in its quiet hours. Refused while a run of ` +
			"it is under way. Answers the run, whose end runs shows.",
		parameters: obj({ task: TaskId }),
		structuredOutputSchema: obj({ run: str() }),
		execute: async ({ task }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(TaskKind, task, "run", ctx)).runNow({}, ctx), context),
			),
	});
}

/** `runs`: a task's newest runs. */
function runs() {
	return defineTool({
		name: "runs",
		description:
			`A task's newest runs (${TASK_FROM}), the newest first: when each was due, its status and why, when it was ` +
			"sent and when it ended (epoch milliseconds); none when you may not open its session. What an agent answered is " +
			"in the run's session.",
		parameters: obj({ task: TaskId, limit: opt(int({ min: 1, max: 50 })) }),
		structuredOutputSchema: obj({ runs: arr(RunRow) }),
		replay: "safe",
		execute: async ({ task, limit }, _api, context) =>
			answered({
				runs: await chord(async (ctx) => {
					const rows = await (await getThingWith(TaskKind, task, "read", ctx)).runs.watch(ctx);
					await rows.stop();
					return rows.value.slice(0, limit ?? 10);
				}, context),
			}),
	});
}

/** `remove`: a task and its run log, for good. */
function remove() {
	return defineTool({
		name: "remove",
		description:
			`Removes a task (${TASK_FROM}) and its run log, for good; pause keeps both. Your role where it lives decides ` +
			"(Move there).",
		parameters: obj({ task: TaskId }),
		structuredOutputSchema: obj({ removed: lit(true) }),
		execute: async ({ task }, _api, context) => {
			await chord(async (ctx) => {
				// Refused as every tool refuses a task they can't reach, before its place is asked for.
				await getThingWith(TaskKind, task, "read", ctx);
				const { workspace } = await ctx.get(ThingPlace, { thing: task });
				const move = withTicks(await ctx.get(Workspace, { workspace: workspace.value }), "move");
				if (move === undefined) throw forbidden(`you may not remove ${task} where it lives (${ROLE_FIX})`);
				await move.removeThing({ thing: task }, ctx);
			}, context);
			return answered({ removed: true as const });
		},
	});
}

/** The session whose agents call: a tool's scope is its worker's. */
function ownSession({ principal }: Ctx<PiRoamPrincipal>): SessionId & WorkspaceId {
	if (principal?.kind !== "worker") throw new Error("scheduler: a session worker's call scope only");
	return principal.session;
}
