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
import { callAnswer, ids, person } from "@earendil-works/pi-roam/v1/testing";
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

/** A task above two sessions that sends to `there`, and what someone let in to `here` alone gets of it. */
async function above(script?: Parameters<typeof place>[0]) {
	p = await place(script);
	const here = await p.session("Here");
	const there = await p.session("There");
	const task = await p.task(p.owner, "Private work", { session: there, prompt: "The secret plan." });
	return { here, there, task };
}

it("keeps a task from who is let in to another session only: its prompt, its runs, and a hand on it", async () => {
	const { here, there, task } = await above(["Ran."]);
	await p.runNow(task);
	await p.runs(task, (newest) => newest?.status === "done");
	const pat = await person(p.server, { name: "Pat", in: [here], role: "participant" }, context);
	const asPat = <T>(fn: (run: PatsTask, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		p.as(pat, async (ctx) =>
			fn(withTicks(await ctx.get(TaskKind.contract, { workspace: here, thing: task }), "run")!, ctx),
		);
	await asPat(async (held, ctx) => {
		assert.equal(await until(held.task, () => true, ctx), null);
		assert.deepEqual(await until(held.runs, () => true, ctx), []);
		await assert.rejects(held.runNow({}, ctx), /may not send/);
		await assert.rejects(held.pause(ctx), /may not send/);
		await assert.rejects(held.resume(ctx), /may not send/);
		// Let in there too: shown while it is open, and theirs to run; hidden again once that is taken back.
		const role = async (as: "participant" | "none") =>
			p.as(p.owner, async (own) => {
				const at = withTicks(await own.get(Workspace, { workspace: there }), "share")!;
				await at.setRole({ party: { kind: "person", person: pat.person }, role: as }, own);
			});
		await role("participant");
		assert.equal((await until(held.task, (state) => state !== null, ctx))!.prompt, "The secret plan.");
		assert.equal((await until(held.runs, (runs) => runs.length > 0, ctx)).length, 1);
		await held.pause(ctx);
		await held.resume(ctx);
		await role("none");
		await until(held.task, (state) => state === null, ctx);
		await until(held.runs, (runs) => runs.length === 0, ctx);
	});
	assert.equal((await p.prompts(there)).length, 1);
	assert.equal((await p.state(task, () => true)).enabled, true);
});

type PatsTask = WithTicks<typeof TaskKind.contract, ["run"]>;

it("keeps a task from another session's agents, who find its name alone", async () => {
	const code = `const tried = {};
		const listed = await tools.rcarmo__scheduler__task__list({});
		const { task, state } = listed.tasks.find(({ name }) => name === "Private work");
		for (const tool of ["run_now", "pause", "resume"])
			tried[tool] = await tools["rcarmo__scheduler__task__" + tool]({ task }).then(() => "let", (e) => String(e.message ?? e));
		const { runs } = await tools.rcarmo__scheduler__task__runs({ task });
		return JSON.stringify({ state, runs: runs.length, tried });`;
	const { here, there, task } = await above([callAnswer("codemode", { code }), "Tried."]);
	// A task of its own session's sets the agent to work.
	const drive = await p.task(p.owner, "Drive", { session: here });
	await p.runNow(drive);
	await p.runs(drive, (newest) => newest?.status === "done");
	const said = JSON.stringify(await p.entries(here)).replaceAll("\\", "");
	assert.ok(!said.includes("The secret plan."), said);
	assert.ok(!said.includes(there), said);
	const refused = "scheduler: you may not send to this task's session";
	const tried = JSON.stringify({ run_now: refused, pause: refused, resume: refused });
	assert.ok(said.includes(`{"state":null,"runs":0,"tried":${tried}}`), said);
	assert.deepEqual(await p.prompts(there), []);
	assert.equal((await p.state(task, () => true)).enabled, true);
});

it("sets a session's model only for who may change it themselves, asked again before each run", async () => {
	p = await place(["Ran."]);
	const session = await p.session("Bob's");
	const own = await p.session("Ann's");
	const model = { ...p.model, model: ids.model("faux-thinking") };
	const ann = await person(p.server, { name: "Ann", in: [own], role: "editor" }, context);
	const role = (as: "participant" | "editor") =>
		p.as(p.owner, async (ctx) => {
			const at = withTicks(await ctx.get(Workspace, { workspace: session }), "share")!;
			await at.setRole({ party: { kind: "person", person: ann.person }, role: as }, ctx);
		});
	const make = (name: string, more: { model?: typeof model }) =>
		p.as(ann, async (ctx) => {
			const at = withTicks(await ctx.get(Workspace, { workspace: own }), "make")!;
			const schedule = { kind: "every", minutes: 60 } as const;
			const input = { session, prompt: "Go.", schedule, timezone: "UTC", ...more };
			return (await at.makeThing({ kind: TaskKind.name, name, input }, ctx)).thing as TaskId;
		});
	const held = <T>(task: TaskId, fn: (ref: AnnsTask, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		p.as(ann, async (ctx) =>
			fn(withTicks(await ctx.get(TaskKind.contract, { workspace: own, thing: task }), "edit", "run")!, ctx),
		);
	await role("participant");
	await assert.rejects(make("Refused", { model }), /may not change the model/);
	const task = await make("Plain", {});
	await assert.rejects(
		held(task, (ref, ctx) => ref.update({ model }, ctx)),
		/may not change the model/,
	);
	await role("editor");
	await held(task, (ref, ctx) => ref.update({ model }, ctx));
	await role("participant");
	await held(task, async (ref, ctx) => {
		await ref.runNow({}, ctx);
		const [run] = await until(ref.runs, ([newest]) => newest?.status === "failed", ctx);
		assert.deepEqual([run!.reason, run!.sentAt], ["accessLost", null]);
	});
	assert.deepEqual(await p.prompts(session), []);
});

type AnnsTask = WithTicks<typeof TaskKind.contract, ["edit", "run"]>;

it("keeps running while the role of someone watching a task changes", async () => {
	const { here, there, task } = await above();
	const pat = await person(p.server, { name: "Pat", in: [here], role: "viewer" }, context);
	const role = (workspace: typeof here, as: "viewer" | "participant" | "none") =>
		p.as(p.owner, async (ctx) => {
			const at = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			await at.setRole({ party: { kind: "person", person: pat.person }, role: as }, ctx);
		});
	await p.as(pat, async (ctx) => {
		const ref = await ctx.get(TaskKind.contract, { workspace: here, thing: task });
		const held = withTicks(ref, "read")!;
		const seen = await held.task.watch(ctx);
		seen.start(async () => {});
		// Each change readmits the object being watched, and with it whatever it follows.
		for (const as of ["participant", "viewer", "participant"] as const) {
			await role(here, as);
			await until(ref.state, () => (withTicks(ref, "run") !== undefined) === (as === "participant"), ctx);
			await new Promise((resolve) => setTimeout(resolve, 300));
		}
		await role(there, "viewer");
		await until(held.task, (state) => state?.prompt === "The secret plan.", ctx);
		await seen.stop();
	});
	assert.equal((await p.state(task, () => true)).enabled, true);
});
