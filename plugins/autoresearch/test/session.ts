// A session on a real server with real workers, whose scripted agent works in a git repository of its own.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { type Context, BACKGROUND_CONTEXT as context, sessionOf, until, uuidv7 } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, type TestServer, testModelProvider, within } from "@earendil-works/pi-roam/v1/testing";

export async function gitRepository(name: string): Promise<string> {
	const repo = await realpath(await mkdtemp(join(tmpdir(), `${name}-`)));
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd: repo });
	git("init", "-q", "-b", "main");
	git("commit", "-q", "--allow-empty", "-m", "first");
	return repo;
}

/** The agent's next message: a script that runs `code`. */
export const call = (code: string) => callAnswer("codemode", { code });

/** `const x` with the answer of an experiment tool. */
export const experiment = (verb: string, args: string) =>
	`const x = await tools.rcarmo__autoresearch__experiment__${verb}(${args});`;

/** Asks the agent of a new session in `repo`, which answers with `script`, a subagent's answers included. */
export async function askAgent(t: TestServer, repo: string, script: readonly string[]) {
	const person = await owner(t, context);
	const { workspace, provider, machine } = await t.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing;
		return {
			workspace: pi,
			provider: await testModelProvider(t, { workspace: pi, by: person, script }, context),
			machine: await until(device, (id) => id !== "", within("This device", ctx)),
		};
	}, context);
	const session = await t.host.root(async (ctx) => {
		const input = {
			model: { provider, model: ids.model("faux-1"), thinking: "off" },
			location: { kind: "folder", location: { machine, folder: ids.folder(repo) } },
		} as const;
		const by = { kind: "person", person: person.person } as const;
		const made = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			// Cast: the machine's id is any thing's id here.
			{ workspace, name: "S", input: input as never, by },
			ctx,
		);
		const control = await ctx.get(SessionControl, { session: sessionOf(made.workspace) });
		const author = { kind: "person", person: person.person, name: "Olivia" } as const;
		await control.send({ text: "Shrink it.", author, requestId: uuidv7() }, ctx);
		return made.workspace;
	}, context);
	return { person, session };
}

/** What the agent wrote to `file`, once it has; the file goes, for the next case. */
export async function written(file: string, { abortSignal: signal }: Context): Promise<string> {
	while (!existsSync(file) || readFileSync(file, "utf8") === "") await delay(50, undefined, { signal });
	const text = readFileSync(file, "utf8").trim();
	await rm(file);
	return text;
}
