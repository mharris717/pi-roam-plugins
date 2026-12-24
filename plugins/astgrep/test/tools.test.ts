// The code tools as a session's agents call them, from a script on a real worker and a real ast-grep: in the
// conversation's folder on This device, with the kind's switches and its refusals.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type FolderPath, until } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	type KindServer,
	kindServer,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { CodeToolsKind } from "../contract.ts";
import { astgrepPlugin } from "../plugin.ts";
import astgrepServer from "../server.ts";
import { withAstGrep } from "./ast-grep.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ENVIRONMENTS = builtInPlugin("environments");
const SOURCE = "console.log(1);\nkeep();\nconsole.log(2);\n";

withAstGrep();

let t: TestServer;
let h: TestHarness;
let folder: FolderPath;

async function start(works = true): Promise<void> {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	folder = ids.folder(await mkdtemp(join(t.home, "astgrep-")));
	await writeFile(join(folder, "a.ts"), SOURCE);
	const machine = await t.host.root(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: ThisDevice.name });
		return (await until(thing, (id) => id !== "", within("This device", ctx))) as MachineId;
	}, context);
	h = await testHarness(
		t,
		{ plugins: [ROOT, ENVIRONMENTS], ...(works ? { location: { machine, folder } } : {}) },
		context,
	);
}

async function stop(): Promise<void> {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
}

/** What a script of the agent's answers: its value, or its error's text. */
async function script(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	return h.results().at(-1)!.text;
}

it("searches, previews, then writes a rewrite in the conversation's folder", async () => {
	await start();
	try {
		const searched = await script(
			'const r = await tools.rcarmo__astgrep__code__search({ pattern: "console.log($A)", language: "ts" }); ' +
				"return [r.total, r.matches[1].line, r.matches[1].captures[0].text].join();",
		);
		assert.match(searched, /2,3,2/);
		const rewrite = 'pattern: "console.log($A)", rewrite: "log($A)", language: "ts"';
		const previewed = await script(
			`const r = await tools.rcarmo__astgrep__code__rewrite({ ${rewrite} }); return [r.dryRun, r.changes, r.edits[0].after].join();`,
		);
		assert.match(previewed, /true,2,log\(1\)/);
		assert.equal(await readFile(join(folder, "a.ts"), "utf8"), SOURCE, "a preview writes nothing");
		const applied = await script(
			`const r = await tools.rcarmo__astgrep__code__rewrite({ ${rewrite}, dryRun: false }); return [r.dryRun, r.changes].join();`,
		);
		assert.match(applied, /false,2/);
		assert.equal(await readFile(join(folder, "a.ts"), "utf8"), "log(1);\nkeep();\nlog(2);\n");
	} finally {
		await stop();
	}
});

it("scans by rules, and says how a call must be fixed", async () => {
	await start();
	try {
		const scanned = await script(
			"const rules = 'id: no-log\\nlanguage: ts\\nseverity: error\\nmessage: No logging\\nrule: {pattern: console.log($A)}'; " +
				"const r = await tools.rcarmo__astgrep__code__scan({ rules }); " +
				"return [r.total, r.rules[0].rule, r.findings[0].severity, r.findings[0].message].join();",
		);
		assert.match(scanned, /2,no-log,error,No logging/);
		assert.match(
			await script('return await tools.rcarmo__astgrep__code__rewrite({ pattern: "a", rewrite: "b" });'),
			/say the pattern's `language`/,
		);
		assert.match(
			await script('return await tools.rcarmo__astgrep__code__rewrite({ pattern: "a" });'),
			/give either `pattern` and `rewrite`/,
		);
	} finally {
		await stop();
	}
});

it("refuses a write that lost its place or would lose code, writing nothing", async () => {
	await start();
	try {
		const call = (rest: string) =>
			script(
				`const r = await tools.rcarmo__astgrep__code__rewrite({ pattern: "console.log($A)", language: "ts", ${rest} }); return r.changes;`,
			);
		assert.match(await call('rewrite: "log($B, $A)"'), /uses \$B, which `pattern` doesn't capture/);
		assert.match(await call('rewrite: "log($$$A)"'), /uses \$\$\$A/);
		assert.match(await call('rewrite: "log($A)", dryRun: false, expect: 3'), /there are 2 changes now, not 3/);
		assert.equal(await readFile(join(folder, "a.ts"), "utf8"), SOURCE);
		assert.match(await call('rewrite: "log($A)", dryRun: false, expect: 2'), /2/);
		assert.equal(await readFile(join(folder, "a.ts"), "utf8"), "log(1);\nkeep();\nlog(2);\n");
	} finally {
		await stop();
	}
});

it("says why a search found nothing, and tries a pattern and a rule on a snippet", async () => {
	await start();
	try {
		const hint = (args: string) =>
			script(`return (await tools.rcarmo__astgrep__code__search({ ${args} })).hint ?? "no hint";`);
		assert.match(await hint('pattern: "f()", language: "py"'), /No `py` file was read/);
		assert.match(
			await hint('pattern: "function $F($$$A) { $$$B }", language: "ts"'),
			/such as a return type; `function \$F` alone matches any/,
		);
		assert.match(await hint('pattern: "gone()", language: "ts"'), /Call `inspect`/);
		assert.match(await hint('pattern: "keep()", language: "ts"'), /no hint/);
		const inspected = await script(
			'const code = "log(1);"; const r = await tools.rcarmo__astgrep__code__inspect({ code, language: "ts", pattern: "log($A)" }); ' +
				"const rules = 'id: no-log\\nlanguage: ts\\nrule: {pattern: log($A)}\\nfix: debug($A)'; " +
				'const s = await tools.rcarmo__astgrep__code__inspect({ code, language: "ts", rules }); ' +
				"return [r.tree.split('\\n')[2].trim(), r.matches[0].captures[0].text, s.matches[0].rule, s.matches[0].fix].join('|');",
		);
		assert.match(inspected, /call_expression 1:1-1:7\|1\|no-log\|debug\(1\)/);
	} finally {
		await stop();
	}
});

it("refuses a regular expression instead of finding nothing, but not code that resembles one", async () => {
	await start();
	try {
		const search = (pattern: string, language = "ts") =>
			script(
				`const r = await tools.rcarmo__astgrep__code__search(${JSON.stringify({ pattern, language })}); return "total " + r.total;`,
			);
		const rewrite = (pattern: string, rewritten: string, language = "ts") =>
			script(
				`const r = await tools.rcarmo__astgrep__code__rewrite(${JSON.stringify({ pattern, rewrite: rewritten, language })}); return r.changes + " " + r.hint;`,
			);
		for (const pattern of ["console.log(.*?)", "console.log(.*)", "console\\.log\\(.+\\)", "log\\w+", "log([^)]*)"]) {
			assert.match(await search(pattern), /looks like a regular expression/, pattern);
		}
		assert.match(await rewrite("console.log(.*)", "log()"), /looks like a regular expression/);
		for (const rewritten of ["log($$$ARGS)", "log($1)"]) {
			const answer = await rewrite("console\\.log\\(\\$\\$\\$ARGS\\)", rewritten);
			assert.match(answer, /`pattern` looks like a regular expression.*without backslashes/, rewritten);
			assert.doesNotMatch(answer, /captures|nothing matches/, rewritten);
		}
		for (const [pattern, language] of [
			["/\\w+(.*)/.test($A)", "ts"],
			['match("\\\\w(.*)")', "ts"],
			["import a.b.*;", "java"],
			["gone(...$A)", "ts"],
			["\\strlen($A)", "php"],
			["$A[^1]", "csharp"],
			["$A.map(\\.name)", "swift"],
		] as const) {
			assert.match(await search(pattern, language), /total 0/, pattern);
		}
		assert.match(await rewrite("console.log($A)", "log($1)"), /uses \$1, a regular expression's group/);
		assert.match(await rewrite("console.log($A)", "log(\\1)"), /uses \\1, a regular/);
		assert.match(await rewrite("console.log($A)", 'log($A, "$1")'), /2 undefined/);
		assert.match(await rewrite("echo $A", "printf $1", "bash"), /0 No `bash` file was read/);
		assert.match(await rewrite("$A.sort()", "$A.sort { $0 < $1 }", "swift"), /0 No `swift` file was read/);
		assert.match(await rewrite("gone($A)", "log($A)"), /0 Call `inspect`/);
	} finally {
		await stop();
	}
});

it("refuses in a conversation that works on no machine", async () => {
	await start(false);
	try {
		assert.match(
			await script('return await tools.rcarmo__astgrep__code__search({ pattern: "a", language: "ts" });'),
			/works on no machine/,
		);
	} finally {
		await stop();
	}
});

let k: KindServer<typeof CodeToolsKind> | undefined;
beforeEach(() => {
	k = undefined;
});
afterEach(() => k?.close());

it("lets an Editor switch a tool off, and a Viewer only see the switches", async () => {
	k = await kindServer({ name: astgrepPlugin.name, root: ROOT, server: astgrepServer }, CodeToolsKind, context);
	const ann = await k.person("Ann");
	const ben = await k.person("Ben");
	const place = await k.workspace(ids.session("s1")); // Pi has the seeded one, and a place holds one
	const thing = await k.thingIn(place, "AST-Grep", { disabled: [] });
	await k.role(place, thing, { kind: "person", person: ann.person }, "editor");
	await k.role(place, thing, { kind: "person", person: ben.person }, "viewer");
	await k.holding(ann, place, thing, async (ref, ctx) => {
		assert.deepEqual(await ref.switchTool!({ tool: "rewrite", on: false }, ctx), ["rewrite"]);
	});
	await k.holding(ben, place, thing, async (ref) => {
		assert.equal(ref.switchTool, undefined);
		assert.deepEqual(ref.disabled!.value, ["rewrite"]);
	});
});
