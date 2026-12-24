// The goal store: one row per goal, keyed by the thing's id (its name and links are the things layer's). Every change
// runs a rule (`rules.ts`) in a transaction, so two callers never count one turn twice. Server code of this plugin only:
// it checks no caller (the things layer admits them).
import {
	bool,
	type Context,
	type EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	GoalCompletion,
	GoalEdit,
	GoalId,
	GoalInput,
	GoalStatus,
	GoalView,
	NOTE_MAX,
	TurnEnd,
	TurnStart,
	unfinished,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";
import * as rules from "./rules.ts";

const Words = str({ min: 1, max: NOTE_MAX });
const Goal = { goal: GoalId };

/** Every goal, its named queries and every change. */
export const GoalStore = goalsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Goal `goal` (`one`), or every goal in `status` with the place it was made at (`standing`). */
		rows: queries(obj({ goal: GoalId, workspace: WorkspaceId, view: GoalView }), {
			one: obj({ goal: GoalId }),
			standing: obj({ status: GoalStatus }),
		}),
		/** Writes a new goal; refused while `workspace` has an unfinished one or, `alone`, one whose turn still runs. */
		make: method(obj({ ...Goal, workspace: WorkspaceId, input: GoalInput, alone: bool() })),
		pause: method(obj(Goal)),
		resume: method(obj(Goal)),
		stop: method(obj(Goal)),
		edit: method(obj({ ...Goal, change: GoalEdit })),
		checkpoint: method(obj({ ...Goal, progress: bool(), summary: Words }), GoalView),
		block: method(obj({ ...Goal, why: Words }), GoalView),
		complete: method(obj({ ...Goal, said: GoalCompletion }), GoalView),
		beginTurn: method(obj({ ...Goal, start: TurnStart }), GoalView),
		interrupt: method(obj(Goal), GoalView),
		meter: method(obj({ ...Goal, tokens: int({ min: 0 }) }), GoalView),
		endTurn: method(obj({ ...Goal, end: TurnEnd }), GoalView),
		/** Removes a goal's row. Safe to repeat. */
		clear: method(obj(Goal)),
	},
});

const Rows = goalsPlugin.table("goals", {
	version: 1,
	// `status` is the row's own, beside it for its index.
	columns: {
		goal: GoalId,
		workspace: WorkspaceId,
		status: str<GoalStatus>(),
		row: json(rules.GoalRow, { version: 1 }),
	},
	key: ["goal"],
	indexes: { by_workspace: ["workspace", "goal"], by_status: ["status", "goal"] },
});

/** What a refused step tells the person. */
const REFUSED = {
	finished: "refusedFinished",
	notActive: "refusedNotActive",
	alreadyActive: "refusedAlreadyActive",
	tokensUsed: "refusedTokens",
	turnsUsed: "refusedTurns",
	minutesUsed: "refusedMinutes",
} as const satisfies Record<rules.Refusal, string>;

/** Serves `GoalStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(GoalStore, (_params, self) => {
		const rows = self.table(Rows);
		/** Goal `goal`'s row put through `rule`. */
		const step = (goal: GoalId, rule: (row: rules.GoalRow, now: EpochMs) => rules.Step, ctx: Context) =>
			self.tx(async (tx) => {
				const stored = await tx.get(rows, { goal });
				if (stored === undefined) throw invalid("args", `goals: no goal ${goal}`, gone);
				const answer = rule(stored.row, epochNow());
				if ("refused" in answer) {
					const refused = messages.message(REFUSED[answer.refused]);
					// The agent reads the error itself, people its message: the same words.
					throw invalid("args", `goals: ${messages.in(undefined).render(refused)}`, { message: refused });
				}
				const { row } = answer;
				if (row !== stored.row) tx.update(rows, { goal }, { status: row.status, row });
				return viewOf(row);
			}, ctx);
		const quiet = async (change: Promise<GoalView>) => {
			await change;
			return null;
		};
		const gone = { message: messages.message("refusedGone") };

		return {
			rows: self.queries(
				rows,
				{
					map: ({ goal, workspace, row }) => ({ goal, workspace, view: viewOf(row) }),
					reads: ["goal", "workspace", "row"],
				},
				{
					one: ({ goal }: { goal: GoalId }) => query(Rows).where((row) => eq(row.goal, goal)),
					standing: ({ status }: { status: GoalStatus }) => query(Rows).where((row) => eq(row.status, status)),
				},
			),
			make: ({ goal, workspace, input, alone }, ctx) =>
				self.tx(async (tx) => {
					for await (const other of tx.rows(
						rows,
						query(Rows).where((row) => eq(row.workspace, workspace)),
					)) {
						if (other.goal === goal) continue;
						if (unfinished(other.status) || (alone && other.row.working)) {
							throw invalid("args", "goals: this session already has an unfinished goal", {
								message: messages.message("oneGoal"),
							});
						}
					}
					const row = rules.start(input, epochNow());
					tx.put(rows, { goal, workspace, status: row.status, row });
					return null;
				}, ctx),
			pause: ({ goal }, ctx) => quiet(step(goal, rules.pause, ctx)),
			resume: ({ goal }, ctx) => quiet(step(goal, rules.resume, ctx)),
			stop: ({ goal }, ctx) => quiet(step(goal, rules.stop, ctx)),
			edit: ({ goal, change }, ctx) => quiet(step(goal, (row, now) => rules.edit(row, change, now), ctx)),
			checkpoint: ({ goal, ...said }, ctx) => step(goal, (row) => rules.checkpoint(row, said), ctx),
			block: ({ goal, why }, ctx) => step(goal, (row, now) => rules.block(row, why, now), ctx),
			complete: ({ goal, said }, ctx) => step(goal, (row, now) => rules.complete(row, said, now), ctx),
			beginTurn: ({ goal, start }, ctx) =>
				step(goal, (row, now) => ({ row: rules.beginTurn(row, start, now) }), ctx),
			interrupt: ({ goal }, ctx) => step(goal, (row, now) => ({ row: rules.interrupt(row, now) }), ctx),
			meter: ({ goal, tokens }, ctx) => step(goal, (row, now) => ({ row: rules.meter(row, tokens, now) }), ctx),
			endTurn: ({ goal, end }, ctx) => step(goal, (row, now) => ({ row: rules.endTurn(row, end, now) }), ctx),
			clear: ({ goal }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(rows, { goal });
					return null;
				}, ctx),
		};
	});
}

/** What a row shows (the columns the rules keep for themselves left out). */
function viewOf(row: rules.GoalRow): GoalView {
	const { objective, rubric, status, reason, note, leftOpen, limits, tokens, turns } = row;
	const { activeMs, activeSince, strikes, working, conversation } = row;
	return {
		objective,
		rubric,
		status,
		reason,
		note,
		leftOpen,
		limits,
		tokens,
		turns,
		activeMs,
		activeSince,
		strikes,
		working,
		conversation,
	};
}
