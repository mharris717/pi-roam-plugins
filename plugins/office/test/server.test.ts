// Who may switch the document tools: the kind's ticks, by role.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type IdOf, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { OfficeToolsKind } from "../contract.ts";
import { officePlugin } from "../plugin.ts";
import officeServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof OfficeToolsKind>;
beforeEach(async () => {
	k = await kindServer({ name: officePlugin.name, root: ROOT, server: officeServer }, OfficeToolsKind, context);
});
afterEach(() => k.close());

/** The tools the plugin seeds in Pi. */
function seeded() {
	return k.host.root(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: OfficeToolsKind.name });
		return (await until(thing, (id) => id !== "", within("the seeded tools", ctx))) as IdOf<typeof OfficeToolsKind>;
	}, context);
}

it("lets an Editor switch a tool off and on", async () => {
	const ann = await k.person("Ann");
	const tools = await seeded();
	await k.role(k.pi, tools, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, k.pi, tools, async (ref, ctx) => {
		assert.deepEqual(await ref.switchTool!({ tool: "write_xlsx", on: false }, ctx), ["write_xlsx"]);
		await until(ref.disabled!, (disabled) => disabled.length === 1, within("the switch", ctx));
		assert.deepEqual(await ref.switchTool!({ tool: "write_xlsx", on: true }, ctx), []);
	});
});

it("lets a Viewer and a Participant see the switches, not change them", async () => {
	const tools = await seeded();
	for (const role of ["viewer", "participant"] as const) {
		const person = await k.person(role);
		await k.role(k.pi, tools, { kind: "person", person: person.person }, role);
		await k.holding(person, k.pi, tools, async (ref, ctx) => {
			assert.equal(ref.switchTool, undefined);
			await until(ref.disabled!, (disabled) => disabled.length === 0, within("the switches", ctx));
		});
	}
});
