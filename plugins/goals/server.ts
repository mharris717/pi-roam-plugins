// The goal kind on the server: its store, who may do what to a goal, and the start of a session's worker when a goal
// there wants the next turn (the worker does the rest: `worker.ts`).
import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	epochNow,
	forbidden,
	type Host,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	reportError,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, setRowFacts, Things, thingServer, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type GoalId, GoalKind, type GoalStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";
import { GoalStore, serveStore } from "./store.ts";

export default defineFacet((host) => {
	serveStore(host);

	thingServer(host, GoalKind, {
		implement: ({ thing: goal, self }) => {
			const store = self.get(GoalStore, {});
			return {
				goal: () =>
					self.derive([self.liveQuery(store.rows.one, { goal }, { first: 1 })], ([{ rows }]) => {
						const row = rows[0];
						if (row === undefined)
							throw invalid("args", "goals: gone", { message: messages.message("refusedGone") });
						return row.view;
					}),
				pause: (ctx) => store.pause({ goal }, ctx),
				resume: (ctx) => store.resume({ goal }, ctx),
				stop: (ctx) => store.stop({ goal }, ctx),
				edit: (change, ctx) => store.edit({ goal, change }, ctx),
				checkpoint: (said, ctx) => store.checkpoint({ goal, ...said }, ctx),
				block: ({ why }, ctx) => store.block({ goal, why }, ctx),
				complete: (said, ctx) => store.complete({ goal, said }, ctx),
				beginTurn: (start, ctx) => store.beginTurn({ goal, start }, ctx),
				interrupt: (_none, ctx) => store.interrupt({ goal }, ctx),
				meter: ({ tokens }, ctx) => store.meter({ goal, tokens }, ctx),
				endTurn: (end, ctx) => store.endTurn({ goal, end }, ctx),
			};
		},
		making: async ({ thing: goal, workspace, input, by }, ctx) => {
			if ((await ctx.get(WorkspaceKindOf, { workspace })).kind.value !== SessionWorkspace.name) {
				throw invalid("args", "goals: a goal belongs in a session", { message: messages.message("sessionOnly") });
			}
			const agent = by.kind === "agent";
			if (agent && input.turns === null) {
				throw forbidden("goals: only a person can set a goal without a turn limit", {
					message: messages.message("personTurns"),
				});
			}
			await (await ctx.get(GoalStore, {})).make({ goal, workspace, input, alone: agent }, ctx);
		},
		/** Its row goes with it. The things layer may run this again: `clear` is safe to repeat. */
		deleted: async (goal, ctx) => {
			await (await ctx.get(GoalStore, {})).clear({ goal }, ctx);
		},
	});

	// A goal takes its turns on its session's worker, which stops when nobody uses it and is not there after a restart:
	// each goal that becomes active (made, resumed, or active as the server starts) has it started once.
	contribute(host, goalsPlugin.id("waker"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(GoalStore, {});
		const active = self.liveQuery(store.rows.standing, { status: "active" }, { first: WATCHED_MAX });
		const woken = new Set<string>();
		const wake = ({ rows }: { readonly rows: readonly { goal: string; workspace: WorkspaceId }[] }) => {
			const now = new Set(rows.map((row) => row.goal));
			for (const goal of woken) if (!now.has(goal)) woken.delete(goal);
			for (const { goal, workspace } of rows) {
				if (woken.has(goal)) continue;
				woken.add(goal);
				startWorker(runtime.value.host, workspace).catch((error: unknown) => {
					// An archived session's worker is refused (its goal goes on once the session is restored and opened), and a
					// closing server starts none.
					if (isChordError(error) && (error.code === "forbidden" || error.code === "released")) return;
					woken.delete(goal);
					reportError("goals: starting a session's worker", error, BACKGROUND_CONTEXT);
				});
			}
		};
		self.on(active, ({ value }) => wake(value));
	});

	// A goal that waits for a person says so in its row's `attention`, which lists show and Notify tells of. The session
	// can't: to it, a turn that ended or was cut off is over like any other.
	contribute(host, goalsPlugin.id("attention"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const store = self.get(GoalStore, {});
		/** Whether each goal waits for a person. All of them: a server that stopped may have left an old word on a row. */
		const goals = self.derive(
			STATUSES.map((status) => self.liveQuery(store.rows.standing, { status }, { first: WATCHED_MAX })),
			(lists) =>
				lists.flatMap(({ rows }) =>
					rows.map(({ goal, view: { status } }) => ({
						goal,
						waits: status === "blocked" || status === "budget_limited",
					})),
				),
		);
		let last: Promise<void> = Promise.resolve();
		/** What the goals' rows are known to say. */
		let said: ReadonlyMap<GoalId, boolean> = new Map();
		const say = async (now: ReadonlyMap<GoalId, boolean>) => {
			const saying = new Map([...now].filter(([goal, waits]) => said.get(goal) === waits));
			const news = [...now].filter(([goal]) => !saying.has(goal));
			said = saying;
			await runtime.value.host.root(async (root) => {
				const things = await root.get(Things, {});
				for (const [goal, waits] of news) {
					const attention = waits ? "needs-you" : "none";
					const [facts] = await things.factsOf({ rows: [goal] }, root);
					// Gone meanwhile: there is no row to say it.
					if (facts === undefined) continue;
					if (facts.attention !== attention)
						await setRowFacts(things, GoalKind, { row: goal, attention, touchedAt: epochNow() }, root);
					saying.set(goal, waits);
				}
			}, BACKGROUND_CONTEXT);
		};
		self.on(goals, ({ value }) => {
			last = last
				.then(() => say(new Map(value.map(({ goal, waits }) => [goal, waits]))))
				.catch((error: unknown) => {
					// What was not said is tried again at the next change. A closing server says nothing.
					if (!isChordError(error)) reportError("goals: saying that a goal waits", error, BACKGROUND_CONTEXT);
				});
		});
	});
});

const STATUSES: readonly GoalStatus[] = ["active", "paused", "blocked", "budget_limited", "complete", "stopped"];

/** How many goals of a status are watched at once; the next ones come in as these move on. */
const WATCHED_MAX = 500;

/** Starts the worker of session `workspace`: reaching its `SessionControl` does, and `answer` changes nothing. */
async function startWorker(host: Pick<Host<PiRoamPrincipal>, "root">, workspace: WorkspaceId): Promise<void> {
	const session = sessionOf(workspace);
	await host.root(async (root) => (await root.get(SessionControl, { session })).answer({}, root), BACKGROUND_CONTEXT);
}
