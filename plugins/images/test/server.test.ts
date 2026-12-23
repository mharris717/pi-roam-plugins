// The image tools kind on the server: its switches, and what each role and the agents may do with them.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type IdOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused } from "@earendil-works/pi-roam/v1/testing";
import { ImageToolsKind } from "../contract.ts";
import { imagesPlugin } from "../plugin.ts";
import server from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof ImageToolsKind>;
let place: WorkspaceId;
beforeEach(async () => {
	k = await kindServer({ name: imagesPlugin.name, root: ROOT, server }, ImageToolsKind, context);
	place = k.pi;
});
afterEach(() => k.world.stop(context));

it("switches a tool off and on for an Editor, and says which are off", async () => {
	const editor = await k.person("Editor");
	const thing = await seeded();
	await k.holding(editor, place, thing, async (tools, ctx) => {
		assert.deepEqual(tools.disabled!.value, []);
		assert.deepEqual(await tools.switchTool!({ tool: "inpaint", on: false }, ctx), ["inpaint"]);
		assert.deepEqual(await tools.switchTool!({ tool: "help", on: false }, ctx), ["help", "inpaint"]);
		assert.deepEqual(await tools.switchTool!({ tool: "inpaint", on: true }, ctx), ["help"]);
	});
});

it("lets a Viewer read the switches and not flip them", async () => {
	const viewer = await k.person("Viewer");
	const thing = await seeded();
	await k.role(place, place, { kind: "person", person: viewer.person }, "viewer");
	const granted = await k.granted(viewer, place, thing);
	assert.ok(granted.includes("read"), granted.join());
	assert.ok(!granted.includes("edit") && !granted.includes("switchTool"), granted.join());
	await k.holding(viewer, place, thing, async (tools) => {
		// What a caller may not do isn't there to call.
		assert.equal(tools.switchTool, undefined);
		assert.deepEqual(tools.disabled!.value, []);
	});
});

it("keeps someone without a role out", async () => {
	const stranger = await k.person("Stranger");
	const thing = await seeded();
	await k.role(place, place, { kind: "person", person: stranger.person }, undefined);
	await refused(k.granted(stranger, place, thing));
});

it("refuses a switch no tool has", async () => {
	const editor = await k.person("Editor");
	const thing = await seeded();
	await k.holding(editor, place, thing, async (tools, ctx) => {
		await assert.rejects(async () => tools.switchTool!({ tool: "paint" as never, on: false }, ctx));
		assert.deepEqual(tools.disabled!.value, []);
	});
});

/** The image tools a new Pi starts with, every switch on. */
async function seeded(): Promise<IdOf<typeof ImageToolsKind>> {
	const by = { kind: "plugin", plugin: imagesPlugin.name } as const;
	// Made as the kind registers, a moment after the start.
	for (let tries = 0; tries < 100; tries += 1) {
		const [made] = await k.things.madeBy(by, ImageToolsKind.name, context);
		if (made !== undefined) return made.thing as IdOf<typeof ImageToolsKind>;
		await new Promise((done) => setTimeout(done, 20));
	}
	throw new Error("the image tools were not made in Pi");
}
