// The engine on a folder of its own, with the real ast-grep: what it finds, counts, cuts, refuses and writes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { promisify } from "node:util";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { applyRewrite, type Command, find, inspect, SHARED_FOLDERS } from "../engine.ts";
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

it("says how many files it read, and shows the lines around a match", async () => {
	await write("a.ts", "one();\nlog(1);\ntwo();\n");
	await write("b.py", "log(1)\n");
	const found = await find(env, run(["--pattern=log($A)", "--context=1"]), 10, context);
	assert.equal(found.scannedFiles, 1);
	assert.equal(found.matches[0]!.lines, "one();\nlog(1);\ntwo();");
	const rust: Command = { verb: "run", options: ["--pattern=log($A)", "--lang=rust"], paths: ["."] };
	assert.equal((await find(env, rust, 10, context)).scannedFiles, 0);
});

it("shows a snippet's tree and what a pattern or rules match in it, leaving no file behind", async () => {
	const left = async () => (await readdir(tmpdir())).filter((name) => /^astgrep-(?!engine)/.test(name));
	const before = await left();
	const code = "log(1);\nconst a = 2;";
	const byPattern = await inspect(
		env,
		{
			code,
			language: "typescript",
			pattern: ["--lang=typescript", "--pattern=log($A)"],
			command: { verb: "run", options: ["--lang=typescript", "--pattern=log($A)"] },
		},
		10,
		context,
	);
	assert.match(byPattern.tree, /^program 1:1-2:13\n {2}expression_statement 1:1-1:8\n {4}call_expression 1:1-1:7\n/);
	assert.match(byPattern.pattern!, /MetaVar \$A/);
	assert.deepEqual([byPattern.treeCut, byPattern.found!.total], [false, 1]);
	const command = { verb: "scan", options: [`--inline-rules=${rule("no-log", "{kind: call_expression}")}`] } as const;
	assert.equal((await inspect(env, { code, language: "ts", command }, 10, context)).found!.total, 1);
	assert.match((await inspect(env, { code: "def f(x", language: "py" }, 10, context)).tree, /ERROR/);
	await assert.rejects(inspect(env, { code, language: "../klingon" }, 10, context), /klingon is not supported/);
	assert.deepEqual(await left(), before);
});

it("cuts a long tree at a line", async () => {
	const { tree, treeCut } = await inspect(env, { code: "log(1);\n".repeat(2_000), language: "ts" }, 10, context);
	assert.equal(treeCut, true);
	assert.ok(tree.length <= 12_000);
	assert.match(tree, /\d+:\d+-\d+:\d+$/);
});

for (const [language, code, pattern] of [
	["bash", "echo hi", "echo $A"],
	["csharp", "class A { void M() { F(1); } }", "F($A)"],
	["elixir", "IO.puts(1)", "IO.puts($A)"],
	["golang", "package a\nfunc f() { g(1) }", "func f() { $$$B }"],
	["haskell", "a = f 1", "a = $B"],
	["kotlin", "fun f() { g(1) }", "g($A)"],
	["python", "f(1)", "f($A)"],
	["ruby", "f(1)", "f($A)"],
	["rust", "fn f() { g(1); }", "g($A)"],
] as const) {
	it(`reads a snippet of ${language}`, async () => {
		const options = [`--lang=${language}`, `--pattern=${pattern}`];
		const { found } = await inspect(env, { code, language, command: { verb: "run", options } }, 10, context);
		assert.deepEqual([found!.scannedFiles, found!.total], [1, 1]);
	});
}

it("stops at a pattern that matches too much", async () => {
	await write("a.ts", "a;\n".repeat(60_000));
	await assert.rejects(find(env, run(["--pattern=a"]), 10, context), /more than 50000 matches/);
});

const posix = { skip: process.platform === "win32" };
const realProgram = async () => (await promisify(execFile)("sh", ["-c", "command -v ast-grep"])).stdout.trim();

/** Writes a script named `name` into `folder`'s own `place`. */
async function program(place: string, name: string, lines: string): Promise<void> {
	await write(`${place}/${name}`, `#!/bin/sh\n${lines}\n`);
	await chmod(join(folder, place, name), 0o755);
}

/** Runs `body` with a script named `name` first on the PATH. */
async function withProgram(name: string, lines: string, body: () => Promise<void>): Promise<void> {
	await program("bin", name, lines);
	const path = process.env.PATH;
	process.env.PATH = `${join(folder, "bin")}:${path}`;
	try {
		await body();
	} finally {
		process.env.PATH = path;
	}
}

/**
 * Runs `body` as on a machine with no ast-grep but what the test puts in `folder`: its `bin` is the PATH, `folder` the
 * home, and its profile gives a login shell only `login` (whatever this machine's /etc/profile says).
 */
async function onBareMachine(body: () => Promise<void>, login = "none"): Promise<void> {
	const before = { PATH: process.env.PATH, HOME: process.env.HOME, SHELL: process.env.SHELL };
	const shared = SHARED_FOLDERS.splice(0);
	await write(".profile", `echo "Welcome to /this/ast-grep"\nPATH="${join(folder, login)}"\n`);
	await mkdir(join(folder, "bin"), { recursive: true });
	await symlink("/bin/sh", join(folder, "bin", "sh"));
	Object.assign(process.env, { PATH: join(folder, "bin"), HOME: folder, SHELL: "/bin/sh" });
	try {
		await body();
	} finally {
		Object.assign(process.env, before);
		SHARED_FOLDERS.push(...shared);
	}
}

/** This machine with a clock 60 times as fast: a limit of a minute is a second. */
function hurried(): NodeExecutionEnv {
	const fast = new NodeExecutionEnv({ cwd: folder });
	const exec = fast.exec.bind(fast);
	fast.exec = (command, options, ctx) =>
		exec(command, options?.timeout === undefined ? options : { ...options, timeout: options.timeout / 60 }, ctx);
	return fast;
}

it("stops a run that takes too long, and says a write may have changed files", posix, async () => {
	const slow = `[ "$1" = --version ] && echo "ast-grep 1.0.0" && exit\nexec sleep 20`;
	await withProgram("ast-grep", slow, async () => {
		const search = find(hurried(), run(["--pattern=a"]), 10, context);
		await assert.rejects(search, /longer than 60 seconds; narrow `paths`/);
		const rewrite = applyRewrite(hurried(), run(["--pattern=a", "--rewrite=b"]), context);
		await assert.rejects(rewrite, /longer than 180 seconds.*some files may already be changed/);
	});
});

it("doesn't make up how much was written when ast-grep doesn't say", posix, async () => {
	await withProgram("ast-grep", "echo ast-grep 1.0.0", async () => {
		assert.equal(await applyRewrite(env, run(["--pattern=a", "--rewrite=b"]), context), undefined);
	});
});

it("asks a machine for its program once, and again when that is gone", posix, async () => {
	const real = await realProgram();
	const logged = `echo "$1" >> "${folder}/calls"\nexec "${real}" "$@"`;
	const search = () => find(new NodeExecutionEnv({ cwd: folder }), run(["--pattern=log($A)"]), 10, context);
	await write("a.ts", "log(1);\n");
	await search();
	await withProgram("ast-grep", logged, async () => {
		for (let i = 0; i < 3; i++) await search();
	});
	assert.equal(await read("calls"), "run\nrun\nrun\n");
	await rm(join(folder, "bin"), { recursive: true });
	const deprecated = `echo 'WARNING: \`sg\` is deprecated. Use \`ast-grep\` instead.' >&2\nexec "${real}" "$@"`;
	await program("bin", "sg", deprecated);
	await onBareMachine(async () => {
		const found = await search();
		assert.deepEqual([found.total, found.warnings], [1, []], "the banner is no warning about the pattern");
		assert.match((await inspect(env, { code: "log(1)", language: "ts" }, 10, context)).tree, /^program /);
	});
	await search();
});

it("finds an ast-grep that only a login shell or an install folder has", posix, async () => {
	const real = await realProgram();
	const search = async () => (await find(env, run(["--pattern=log($A)"]), 10, context)).total;
	const logged = `echo "$0" >> "${folder}/calls"\nexec "${real}" "$@"`;
	await write("a.ts", "log(1);\n");
	await program("odd", "ast-grep", logged);
	await onBareMachine(async () => {
		assert.equal(await search(), 1);
		assert.match(await read("calls"), /odd\/ast-grep/);
		await rm(join(folder, "odd"), { recursive: true });
		for (const place of [".cargo/bin", "shared"]) {
			await program(place, "ast-grep", logged);
			if (place === "shared") SHARED_FOLDERS.push(join(folder, place));
			assert.equal(await search(), 1, "looks again when the one it knew is gone");
			assert.ok((await read("calls")).includes(`${place}/ast-grep`));
			await rm(join(folder, place), { recursive: true });
		}
		SHARED_FOLDERS.splice(0);
		await assert.rejects(search(), /not installed on this machine/);
	}, "odd");
});

it("asks for an update of an ast-grep that is too old", posix, async () => {
	await onBareMachine(async () => {
		// The program an earlier test found is not here: this forgets it.
		await assert.rejects(find(env, run(["--pattern=a"]), 10, context), /not installed/);
		await program("bin", "ast-grep", "echo ast-grep 0.29.0");
		await assert.rejects(find(env, run(["--pattern=a"]), 10, context), /is 0\.29\.0; update it to 0\.30 or newer/);
	});
});

it("names a rule's own captures only", async () => {
	await write("a.ts", "const h = async () => { await g(); };\n");
	const rules = rule("t", "{pattern: await $E, inside: {kind: arrow_function, stopBy: end}}");
	const [match] = (await find(env, scan(rules), 10, context)).matches;
	assert.deepEqual(match!.captures, [{ name: "E", text: "g()" }]);
});

it("keeps its own bookkeeping out of refusals", async () => {
	await assert.rejects(find(env, scan("id: x\nrule: {}"), 10, context), (error: Error) => !/sg: /.test(error.message));
	const project: Command = { verb: "scan", options: [], paths: ["."] };
	await assert.rejects(find(env, project, 10, context), (error: Error) => !/sg: /.test(error.message));
});

it("doubts a pattern, not a path it can't read or a project's own parsers", async () => {
	await write("a.ts", "log(1);\n");
	await write(
		"sgconfig.yml",
		"ruleDirs: []\ncustomLanguages:\n  foo:\n    libraryPath: ./foo.so\n    extensions: [foo]\n",
	);
	const command = run(["--pattern=log($A)", "--rewrite=debug($A)"], ["gone", "a.ts"]);
	const found = await find(env, command, 10, context);
	assert.match(found.warnings.join(), /gone: No such file.*custom languages are ignored/);
	assert.deepEqual(found.doubts, []);
	assert.equal(await applyRewrite(env, command, context), 1);
	assert.equal(await read("a.ts"), "debug(1);\n");
	assert.match((await find(env, run(["--pattern=log($A"]), 10, context)).doubts.join(), /ERROR node/);
});

it("says how to install ast-grep where there is none, and never takes another `sg` for it", posix, async () => {
	await program("bin", "sg", `echo called >> "${folder}/calls"\necho "Usage: sg group"`);
	await onBareMachine(() =>
		assert.rejects(find(env, run(["--pattern=a"]), 10, context), /npm install --global @ast-grep\/cli/),
	);
	assert.equal(await read("calls"), "called\n", "only asked for its version");
});

it("answers nothing found beside a path it can't read", async () => {
	await write("a.ts", "log(1);\n");
	const beside = ["gone", "a.ts"];
	const found = await find(env, run(["--pattern=nope($A)"], beside), 10, context);
	assert.deepEqual([found.total, found.scannedFiles, found.doubts], [0, 1, []]);
	assert.match(found.warnings.join(), /gone: No such file/);
	const clean = await find(env, scan(rule("no-evil", "{pattern: evil()}"), beside), 10, context);
	assert.deepEqual([clean.total, clean.warnings.length], [0, 1]);
	assert.match((await find(env, run(["--pattern=nope($A"], beside), 10, context)).doubts.join(), /ERROR node/);
});
