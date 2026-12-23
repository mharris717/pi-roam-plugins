// Who may schedule prompts for a session, and what becomes of tasks whose session goes.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type PluginName,
	ThingsList,
	until,
	type WithTicks,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { callAnswer, person } from "@earendil-works/pi-roam/v1/testing";
import { type TaskId, TaskKind } from "../contract.ts";
import { type Place, place } from "./place.ts";

type Move = WithTicks<typeof Workspace, ["move"]>;

let p: Place;
afterEach(async () => {
	await p?.close();
});

it("refuses a session its author may not send to, and stops when that is taken away", async () => {
	p = await place(["Said."]);
	const session = await p.session("Shared");
	const ann = await person(p.server, { name: "Ann" }, context);
	const party = { kind: "person", person: ann.person } as const;
	const share = async (role: "editor" | "viewer") =>
		p.as(p.owner, async (ctx) => {
			const at = withTicks(await ctx.get(Workspace, { workspace: session }), "share")!;
			await at.setRole({ party, role }, ctx);
		});
	await p.as(p.owner, async (ctx) => {
		const at = withTicks(await ctx.get(Workspace, { workspace: p.home }), "share")!;
		await at.setRole({ party, role: "editor" }, ctx);
	});
	await share("viewer");
	await assert.rejects(p.task(ann, "Not hers", { session }), /may not send/);
	await share("editor");
	const task = await p.task(ann, "Hers", { session });
	await share("viewer");
	await p.runNow(task);
	const [run] = await p.runs(task, (newest) => newest?.status === "failed");
	assert.deepEqual([run!.reason, run!.sentAt], ["accessLost", null]);
	const state = await p.state(task, ({ stopped }) => stopped !== null);
	assert.deepEqual([state.stopped, state.nextAt], ["accessLost", null]);
	// Whoever sets it up again answers for it.
	await p.held(p.owner, task, (ref, ctx) => ref.update!({ enabled: true, prompt: "Mine now." }, ctx));
	await p.runNow(task);
	await p.runs(task, (newest) => newest?.cause === "manual" && newest.status === "done");
});

it("skips an archived session, and stops for one removed for good", async () => {
	p = await place();
	const session = await p.session("Going");
	const task = await p.task(p.owner, "Going", { session });
	const later = await p.task(p.owner, "Going too", { session });
	const move = <T>(fn: (home: Move, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		p.as(p.owner, async (ctx) => fn(withTicks(await ctx.get(Workspace, { workspace: p.home }), "move")!, ctx));
	await move((home, ctx) => home.archiveWorkspace({ workspace: session, archived: true }, ctx));
	await p.runNow(task);
	const [run] = await p.runs(task, (newest) => newest?.reason === "sessionArchived");
	assert.equal(run!.status, "skipped");
	assert.equal((await p.state(task, () => true)).enabled, true);
	await move((home, ctx) => home.removeWorkspace({ workspace: session }, ctx));
	for (const gone of [task, later])
		assert.equal((await p.state(gone, ({ stopped }) => stopped !== null)).stopped, "sessionRemoved");
	await assert.rejects(
		p.held(p.owner, later, (ref, ctx) => ref.update!({ muted: true }, ctx)),
		/may not send/,
	);
});

it("lets no scheduled run make tasks: only a session its people set to work", async () => {
	const code = `return await tools.rcarmo__scheduler__task__make({ name: "Another", prompt: "Go.", timezone: "UTC",
		schedule: { kind: "every", minutes: 1 } })`;
	p = await place([callAnswer("codemode", { code }), "Tried."]);
	const session = await p.session("Eager");
	const task = await p.task(p.owner, "First", { session });
	await p.runNow(task);
	await p.runs(task, (newest) => newest?.status === "done");
	const names = await p.as(p.owner, async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: session, kind: TaskKind.name, from: "" });
		return (await until(list, () => true, ctx)).rows.map(({ name }) => name);
	});
	assert.ok(!names.includes("Another"), names.join());
});

it("runs a task another plugin's server code made, which sends as that plugin's server", async () => {
	p = await place(["Tidied."]);
	const session = await p.session("Memory");
	const task = await p.asServer(async (ctx) => {
		const made = await makeThing(
			await ctx.get(Things, {}),
			TaskKind,
			{
				workspace: session,
				name: "Nightly tidy",
				input: {
					session,
					prompt: "Tidy your notes.",
					schedule: { kind: "cron", expression: "0 3 * * *" },
					timezone: "UTC",
				},
				by: { kind: "plugin", plugin: "acme.dream" as PluginName, name: "nightly" },
			},
			ctx,
		);
		return made.thing as TaskId;
	});
	await p.as(p.owner, async (ctx) => {
		const run = withTicks(await ctx.get(TaskKind.contract, { workspace: session, thing: task }), "run")!;
		await run.runNow({}, ctx);
		await until(run.runs, ([newest]) => newest?.status === "done", ctx);
	});
	assert.equal((await p.prompts(session)).length, 1);
});

it("lets a viewer read a task, a participant run it, and only an editor change or make one", async () => {
	p = await place(["Ran."]);
	const session = await p.session("Roles");
	const task = await p.task(p.owner, "Roles", { session });
	const ticksOf = async (role: "viewer" | "participant" | "editor") => {
		const who = await person(p.server, { name: role, in: [p.home], role }, context);
		return p.as(who, async (ctx) => {
			const ref = await ctx.get(TaskKind.contract, { workspace: p.home, thing: task });
			const place = await ctx.get(Workspace, { workspace: p.home });
			const makes = withTicks(place, "make") !== undefined;
			const held = (["read", "run", "edit"] as const).filter((tick) => withTicks(ref, tick) !== undefined);
			// A call past the ticks is refused by the server, not only left out here.
			if (role === "viewer")
				await assert.rejects(async () => (ref as unknown as { pause(c: Ctx): Promise<unknown> }).pause(ctx));
			return [...held, ...(makes ? ["make"] : [])];
		});
	};
	assert.deepEqual(await ticksOf("viewer"), ["read"]);
	assert.deepEqual(await ticksOf("participant"), ["read", "run"]);
	assert.deepEqual(await ticksOf("editor"), ["read", "run", "edit", "make"]);
	assert.equal((await p.state(task, () => true)).enabled, true);
});
