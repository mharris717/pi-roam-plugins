// The engine on a folder of its own, with the real ast-grep: what it finds, counts, cuts, refuses and writes.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { applyRewrite, type Command, find } from "../engine.ts";
import { withAstGrep } from "./ast-grep.ts";

withAstGrep();

let folder: string;
let env: NodeExecutionEnv;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "astgrep-engine-"));
	env = new NodeExecutionEnv({ cwd: folder });
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const write = async (file: string, text: string) => {
	await mkdir(join(folder, file, ".."), { recursive: true });
	await writeFile(join(folder, file), text);
};
const read = (file: string) => readFile(join(folder, file), "utf8");
const run = (options: string[], paths = ["."]): Command => ({ verb: "run", options: ["--lang=ts", ...options], paths });
const scan = (rules: string, paths = ["."]): Command => ({ verb: "scan", options: [`--inline-rules=${rules}`], paths });
const rule = (id: string, body: string) => `id: ${id}\nlanguage: ts\nseverity: error\nmessage: found\nrule: ${body}`;

it("finds by syntax with 1-based places and captured source, past non-ASCII text", async () => {
	await write("b.ts", 'const é = "ü"; log("é",\n  é, 2);\n');
	await write("a.ts", '// log(1)\nconst s = "log(1)";\nlog(1);\n');
	const found = await find(env, run(["--pattern=log($$$ARGS)"]), 10, context);
	assert.deepEqual(
		found.matches.map(({ file, line, column, endLine }) => [file, line, column, endLine]),
		[
			["a.ts", 3, 1, 3],
			["b.ts", 1, 16, 2],
		],
		"neither the comment nor the string",
	);
	assert.deepEqual(found.matches[1]!.captures, [{ name: "ARGS", text: '"é",\n  é, 2' }]);
	assert.deepEqual([found.total, found.fileCount, found.truncated], [2, 2, false]);
});

it("answers nothing found as an empty answer", async () => {
	await write("a.ts", "log(1);\n");
	assert.equal((await find(env, run(["--pattern=nope()"]), 10, context)).total, 0);
});

it("counts every match but shows only the limit, and cuts long texts", async () => {
	await write("a.ts", `log("${"x".repeat(5_000)}");\n${"log(1);\n".repeat(300)}`);
	const found = await find(env, run(["--pattern=log($A)"]), 5, context);
	assert.deepEqual([found.total, found.matches.length, found.truncated], [301, 5, true]);
	assert.ok(found.matches[0]!.text.length < 2_100);
});

it("keeps the whole answer within its budget", async () => {
	await write("a.ts", `log("${"x".repeat(1_900)}");\n`.repeat(200));
	const found = await find(env, run(["--pattern=log($A)"]), 500, context);
	assert.equal(found.total, 200);
	assert.equal(found.truncated, true);
	assert.ok(JSON.stringify(found.matches).length < 62_000);
});

it("counts the replacements ast-grep writes, nested matches left out, and writes them", async () => {
	await write("a.ts", "log(1, log(2));\nlog(3);\n");
	await write("b.py", "log(1)\n");
	const command = run(["--pattern=log($$$A)", "--rewrite=debug($$$A)"]);
	const found = await find(env, command, 10, context);
	assert.deepEqual([found.total, found.changes, found.changedFiles], [3, 2, [{ file: "a.ts", count: 2 }]]);
	assert.equal(await read("a.ts"), "log(1, log(2));\nlog(3);\n", "finding writes nothing");
	assert.equal(await applyRewrite(env, command, context), 2);
	assert.equal(await read("a.ts"), "debug(1, log(2));\ndebug(3);\n");
	assert.equal(await read("b.py"), "log(1)\n");
});

it("shows what a fix that reaches past its match replaces", async () => {
	await write("a.ts", "f(é, b, c);\n");
	const rules = `${rule("drop", "{pattern: b, inside: {kind: arguments}}")}\nfix: {template: '', expandEnd: {regex: ','}}`;
	const [match] = (await find(env, scan(rules), 10, context)).matches;
	assert.deepEqual(match!.edit, { before: "b,", after: "" });
});

it("reports findings per rule; an error-level finding is no failure", async () => {
	await write("a.ts", "log(1);\nevil();\nlog(2);\n");
	const found = await find(
		env,
		scan(`${rule("no-log", "{pattern: log($A)}")}\n---\n${rule("no-evil", "{pattern: evil()}")}`),
		10,
		context,
	);
	assert.deepEqual(found.rules, [
		{ rule: "no-evil", severity: "error", count: 1 },
		{ rule: "no-log", severity: "error", count: 2 },
	]);
	assert.equal(found.matches[0]!.edit, undefined);
});

it("refuses in ast-grep's words: a bad rule, an unknown language, no project, a missing path", async () => {
	await write("a.ts", "log(1);\n");
	await assert.rejects(find(env, scan("id: x\nrule: {}"), 10, context), /missing field `language`/);
	const klingon: Command = { verb: "run", options: ["--pattern=a", "--lang=klingon"], paths: ["."] };
	await assert.rejects(find(env, klingon, 10, context), /klingon is not supported/);
	await assert.rejects(find(env, { verb: "scan", options: [], paths: ["."] }, 10, context), /No ast-grep project/);
	await assert.rejects(find(env, run(["--pattern=log($A)"], ["gone"]), 10, context), /gone: No such file/);
	const partly = await find(env, run(["--pattern=log($A)"], ["gone", "a.ts"]), 10, context);
	assert.equal(partly.total, 1);
	assert.match(partly.warnings.join(), /gone: No such file/);
});

it("never reads a pattern or a path as an option", async () => {
	await write("-U.ts", "x = -y;\n");
	const found = await find(env, run(["--pattern=-y", "--rewrite=-z"], ["-U.ts"]), 10, context);
	assert.equal(found.total, 1);
	assert.equal(await read("-U.ts"), "x = -y;\n");
});

it("warns of a pattern that doesn't parse", async () => {
	await write("a.ts", "log(1);\n");
	assert.match((await find(env, run(["--pattern=log($A"]), 10, context)).warnings.join(), /ERROR node/);
});

it("stops at a pattern that matches too much", async () => {
	await write("a.ts", "a;\n".repeat(60_000));
	await assert.rejects(find(env, run(["--pattern=a"]), 10, context), /more than 50000 matches/);
});

it(
	"says how to install ast-grep where there is none, and never takes another `sg` for it",
	{
		skip: process.platform === "win32",
	},
	async () => {
		const bin = join(folder, "bin");
		await write("bin/sg", `#!/bin/sh\necho called >> "${folder}/calls"\necho "Usage: sg group"\n`);
		await chmod(join(bin, "sg"), 0o755);
		const path = process.env.PATH;
		process.env.PATH = bin;
		try {
			await assert.rejects(find(env, run(["--pattern=a"]), 10, context), /npm install --global @ast-grep\/cli/);
		} finally {
			process.env.PATH = path;
		}
		assert.equal(await read("calls"), "called\n", "only asked for its version");
	},
);
