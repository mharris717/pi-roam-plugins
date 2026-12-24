// The image tools with an agent on a faux model, working on This device: what a script calls, through the built facets,
// so the npm packages, their WebAssembly and the fonts load as in a real session; and the switch that takes a tool away.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type IdOf,
	type KindName,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { ImageToolsKind } from "../contract.ts";
import { ImageEngine } from "../engine.ts";
import packageJson from "../package.json" with { type: "json" };

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const { resolve } = createRequire(join(ROOT, "package.json"));
const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>';

let root: string;
let folder: FolderPath;
let t: TestServer;
let h: TestHarness;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "images-tools-"));
	folder = join(root, "work") as FolderPath;
	await mkdir(folder);
	await writeFile(join(folder, "red.svg"), SVG);
	// The plugin as an install leaves it: its npm dependencies in its own `node_modules`, not up in the workspace's.
	const plugin = join(root, "images");
	await cp(ROOT, plugin, { recursive: true, filter: (path) => !path.includes("node_modules") });
	for (const name of Object.keys(packageJson.dependencies)) {
		await cp(await packageFolder(name), join(plugin, "node_modules", name), { recursive: true });
	}
	t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	const machine = (await only(ThisDevice.name)) as MachineId;
	h = await testHarness(
		t,
		{
			plugins: [plugin, builtInPlugin("environments"), builtInPlugin("providers"), builtInPlugin("mentions")],
			location: { machine, folder },
		},
		context,
	);
	await h.held((await only(ImageToolsKind.name)) as ThingId, () => true, context);
});

after(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await rm(root, { recursive: true, force: true });
	}
});

it("converts an image from a script, and refuses to replace it", async () => {
	const made = await script(`return await tools.rcarmo__images__tools__process({
		input: "red.svg", output: "out/red.webp", steps: [{ op: "resize", width: 20 }], quality: 100,
	});`);
	assert.match(made, /"width":20,"height":10,"frames":1,"alpha":false,"format":"webp"/);
	const bytes = await readFile(join(folder, "out/red.webp"));
	const [frame] = (await new ImageEngine(resolve).decode(new Uint8Array(bytes), "red.webp")).frames;
	assert.deepEqual([...frame!.rgba.subarray(0, 4)], [255, 0, 0, 255]);

	const again = await script(
		'return await tools.rcarmo__images__tools__process({ input: "red.svg", output: "out/red.webp" });',
	);
	assert.match(again, /already exists: write to another path, or pass overwrite: true/);
	assert.deepEqual(await readFile(join(folder, "out/red.webp")), bytes);
	assert.deepEqual(h.errors, []);
});

it("answers the guide, naming every tool as the script calls it", async () => {
	const guide = await script("return await tools.rcarmo__images__tools__help({});");
	assert.match(guide, /# Image tools/);
	assert.match(guide, /tools\.rcarmo__images__tools__process/);
});

it("refuses to inpaint with a model the session doesn't have", async () => {
	const answer = await script(`return await tools.rcarmo__images__tools__inpaint({
		provider: "none", model: "none", image: "red.svg", mask: "red.svg", prompt: "a tree", output: "tree.png",
	});`);
	assert.match(answer, /none/);
	await assert.rejects(readFile(join(folder, "tree.png")), { code: "ENOENT" });
});

it("takes a tool away with its switch, and keeps the others", async () => {
	const principal = await owner(t, context);
	const thing = (await only(ImageToolsKind.name)) as IdOf<typeof ImageToolsKind>;
	await t.host.root(
		async (ctx) => {
			const tools = await ctx.get(ImageToolsKind.contract, { workspace: h.workspace, thing });
			assert.deepEqual(await tools.switchTool!({ tool: "inpaint", on: false }, ctx), ["inpaint"]);
		},
		context,
		{ principal },
	);
	// The switch reaches the worker a moment later.
	const names =
		"return Object.keys(tools).filter((name) => name.startsWith('rcarmo__images__tools__')).sort().join();";
	let listed = "";
	for (let tries = 0; tries < 20; tries += 1) {
		listed = await script(names);
		if (!listed.includes("inpaint")) break;
		await new Promise((done) => setTimeout(done, 100));
	}
	assert.doesNotMatch(listed, /inpaint/);
	assert.match(listed, /rcarmo__images__tools__process/);
});

/** The one thing of kind `kind` a fresh Pi has. */
async function only(kind: KindName): Promise<ThingId> {
	const thing = await t.host.root(async (ctx) => (await ctx.get(OneThing, { kind })).thing.value, context);
	assert.ok(thing !== null && thing !== undefined, `no ${kind}`);
	return thing;
}

/** The agent runs `code` in code mode: what the model gets back. */
async function script(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go on.", context)).status, "done");
	return h.results().at(-1)!.text;
}

/** Where npm put package `name`: the folder of its package.json, above the file it resolves to. */
async function packageFolder(name: string): Promise<string> {
	for (const root of createRequire(join(ROOT, "package.json")).resolve.paths(name) ?? []) {
		const at = join(root, name);
		if (
			await readFile(join(at, "package.json")).then(
				() => true,
				() => false,
			)
		)
			return at;
	}
	throw new Error(`${name} is not installed: ${dirname(ROOT)}`);
}
