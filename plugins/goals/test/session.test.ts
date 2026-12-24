// Goals on a real server with real session workers: a goal that nobody watches gets its worker started and its turns
// taken, also after the server restarts; who may do what with one; and where one can't be made.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	epochNow,
	type PiRoamPrincipal,
	sessionOf,
	sleep,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type GoalId, type GoalInput, GoalKind, type GoalView } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
before(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
});
after(() => t?.close(context));

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

/** Runs `fn` with `goal` held by `principal`. */
function holding<T>(
	principal: PiRoamPrincipal,
	workspace: WorkspaceId,
	goal: GoalId,
	fn: (ref: Awaited<ReturnType<typeof goalAt>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return t.host.root(async (ctx) => fn(await goalAt(ctx, workspace, goal), ctx), context, { principal });
}
const goalAt = (ctx: Ctx<PiRoamPrincipal>, workspace: WorkspaceId, thing: GoalId) =>
	ctx.get(GoalKind.contract, { workspace, thing });

/** A session whose model answers with `script`, the last answer again and again. */
async function sessionWith(script: Parameters<typeof testModelProvider>[1]["script"]): Promise<WorkspaceId> {
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return asServer(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: pi, name: "S", input: { model }, by },
			ctx,
		);
		return made.workspace;
	});
}

function goalIn(workspace: WorkspaceId, input: GoalInput): Promise<GoalId> {
	return asServer(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeThing(await ctx.get(Things, {}), GoalKind, { workspace, name: "Goal", input, by }, ctx);
		return made.thing;
	});
}

const goalWhen = (workspace: WorkspaceId, goal: GoalId, what: string, when: (goal: GoalView) => boolean) =>
	holding(owner, workspace, goal, async (ref, ctx) => until(withTicks(ref, "read")!.goal, when, within(what, ctx)));

describe("a session nobody has open", () => {
	it("has its worker started, and its goal stops after three turns without progress", async () => {
		const workspace = await sessionWith(["Nothing new."]);
		const goal = await goalIn(workspace, { objective: "Find the flaky test" });
		const view = await goalWhen(workspace, goal, "blocked", ({ status }) => status === "blocked");
		assert.deepEqual([view.reason, view.turns, view.strikes], ["no_progress", 3, 3]);
		assert.ok(view.tokens > 0);
	});
});

describe("a server that restarts", () => {
	it("goes on with an active goal and leaves a paused one alone", async () => {
		const [going, waiting] = [await sessionWith(["Nothing new."]), await sessionWith(["Nothing new."])];
		const goal = await goalIn(going, { objective: "Find the flaky test" });
		await goalWhen(going, goal, "its first turn", ({ turns }) => turns >= 1);
		const paused = await goalIn(waiting, { objective: "Write the docs" });
		await holding(owner, waiting, paused, (ref, ctx) => withTicks(ref, "steer")!.pause(ctx));
		await goalWhen(waiting, paused, "no turn under way", ({ working }) => !working);
		const { turns } = await goalWhen(waiting, paused, "paused", ({ status }) => status === "paused");

		// As if the server had stopped after a Resume, before the row was told.
		const fact = { row: paused, attention: "needs-you", touchedAt: epochNow() } as const;
		await asServer(async (ctx) => setRowFacts(await ctx.get(Things, {}), GoalKind, fact, ctx));

		t = await t.restart(context);
		const view = await goalWhen(going, goal, "blocked", ({ status }) => status === "blocked");
		assert.deepEqual([view.reason, view.turns], ["no_progress", 3]);
		const still = await goalWhen(waiting, paused, "paused", ({ status }) => status === "paused");
		assert.equal(still.turns, turns);
		assert.equal((await t.workers(context))[sessionOf(waiting)], undefined, "nothing started its worker");
		// Both rows are put right: what the one said before the stop, and what the other says since.
		await asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const waiting = within("the rows to say who waits", ctx);
			const said = async () =>
				(await things.factsOf({ rows: [paused, goal] }, waiting)).map((row) => row?.attention);
			while ((await said()).join() !== "none,needs-you") await sleep(50, waiting);
		});
	});
});

describe("who gets what", () => {
	let workspace: WorkspaceId;
	let goal: GoalId;
	before(async () => {
		workspace = await sessionWith(["Nothing new."]);
		goal = await goalIn(workspace, { objective: "Find the flaky test", tokens: 50_000 });
		await holding(owner, workspace, goal, (ref, ctx) => withTicks(ref, "steer")!.pause(ctx));
	});

	it("a Viewer sees a goal and can't touch it", async () => {
		const viewer = await person(t, { name: "Vera", in: [workspace], role: "viewer" }, context);
		await holding(viewer, workspace, goal, async (ref, ctx) => {
			const read = withTicks(ref, "read")!;
			assert.equal((await until(read.goal, () => true, ctx)).status, "paused");
			for (const tick of ["steer", "report", "drive"] as const) assert.equal(withTicks(ref, tick), undefined, tick);
			assert.equal(ref.stop, undefined);
		});
	});

	it("an Editor steers it, but doesn't speak for the agent or the worker", async () => {
		const editor = await person(t, { name: "Edie", in: [workspace], role: "editor" }, context);
		await holding(editor, workspace, goal, async (ref, ctx) => {
			await withTicks(ref, "steer")!.edit({ turns: 7 }, ctx);
			const view = await until(ref.goal!, ({ limits }) => limits.turns === 7, within("the new limit", ctx));
			assert.deepEqual(view.limits, { tokens: 50_000, turns: 7, minutes: null });
			await refused(withTicks(ref, "steer")!.edit({ tokens: 5 }, ctx), "invalid");
			for (const tick of ["report", "drive"] as const) assert.equal(withTicks(ref, tick), undefined, tick);
			for (const member of ["complete", "endTurn", "meter"] as const) assert.equal(ref[member], undefined, member);
		});
	});

	it("the session's own agent reports and drives, but doesn't steer", async () => {
		const worker: PiRoamPrincipal = { kind: "worker", session: sessionOf(workspace) };
		await holding(worker, workspace, goal, async (ref, ctx) => {
			assert.equal(withTicks(ref, "steer"), undefined);
			assert.equal(ref.resume, undefined);
			await refused(withTicks(ref, "report")!.block({ why: "A key" }, ctx), "invalid", "refusedNotActive");
			// An agent reads the error's own words.
			await assert.rejects(withTicks(ref, "report")!.block({ why: "A key" }, ctx), /This goal isn't active\./);
			assert.notEqual(withTicks(ref, "drive"), undefined);
		});
	});
});

describe("making one", () => {
	it("is refused outside a session, and while another is unfinished", async () => {
		await refused(goalIn(pi, { objective: "Ship it" }), "invalid", "sessionOnly");
		const workspace = await sessionWith(["Nothing new."]);
		const goal = await goalIn(workspace, { objective: "Ship it" });
		await refused(goalIn(workspace, { objective: "Ship more" }), "invalid", "oneGoal");
		await holding(owner, workspace, goal, (ref, ctx) => withTicks(ref, "steer")!.stop(ctx));
		await goalIn(workspace, { objective: "Ship more" });
	});
});
