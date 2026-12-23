import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/server";
import { owner, person, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { EditorSource } from "../contract.ts";
import { DEFAULT_EDITOR_URL, EDITOR_URL_VARIABLE } from "../editor-url.ts";
import { connector, file, shape } from "./diagrams.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
	delete process.env[EDITOR_URL_VARIABLE];
	for (const end of cleanups.splice(0).reverse()) await end();
});

async function serving() {
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	cleanups.push(() => server.close(context));
	return server;
}

/** The editor's address as `who` reads it, and the page's `frame-src`. */
async function source(server: Awaited<ReturnType<typeof serving>>, who: Awaited<ReturnType<typeof owner>>) {
	const client = await server.client(who, context);
	const held = client.hold(EditorSource, {}, context);
	const watch = await held.url.watch(context);
	const url = watch.value;
	await watch.stop();
	held.release();
	const response = await fetch(`http://127.0.0.1:${server.port}/`);
	const csp = response.headers.get("content-security-policy") ?? "";
	return { url, frames: /frame-src ([^;]*)/.exec(csp)?.[1]?.split(" ") ?? [] };
}

it("lets every signed-in person's page frame draw.io's host, and no other", async () => {
	const server = await serving();
	for (const who of [await owner(server, context), await person(server, { name: "Vera" }, context)]) {
		const { url, frames } = await source(server, who);
		assert.equal(url, DEFAULT_EDITOR_URL);
		assert.ok(frames.includes("https://embed.diagrams.net"), frames.join(" "));
	}
	assert.deepEqual(server.errors, []);
});

it("frames the copy the server's environment names instead", async () => {
	process.env[EDITOR_URL_VARIABLE] = "https://draw.example.test/app/";
	const server = await serving();
	const { url, frames } = await source(server, await owner(server, context));
	assert.equal(url, "https://draw.example.test/app/");
	assert.ok(frames.includes("https://draw.example.test"));
	assert.ok(!frames.includes("https://embed.diagrams.net"));
});

it("gives agents validate and inspect in code mode", async () => {
	const server = await serving();
	const harness = await testHarness(server, { plugins: [ROOT] }, context);
	cleanups.push(() => harness.close(context));
	const good = JSON.stringify(file(shape("a", "Shop"), shape("b", "API"), connector("e", "a", "b")));
	const bad = JSON.stringify(file(shape("a", "Shop"), connector("e", "a", "gone")));
	const code = `
		const ok = await tools.rcarmo__drawio__diagram__validate({ xml: ${good} });
		const wrong = await tools.rcarmo__drawio__diagram__validate({ xml: ${bad} });
		const { pages } = await tools.rcarmo__drawio__diagram__inspect({ xml: ${good} });
		const refused = await tools.rcarmo__drawio__diagram__inspect({ xml: "<mxfile>" }).catch((error) => String(error));
		return { ok: ok.valid, wrong: wrong.findings[0].cell, labels: pages[0].shapes.map((s) => s.label), refused };`;
	harness.respond([
		fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
		fauxAssistantMessage("Done"),
	]);
	await harness.ask("Check the diagram", context);
	const answer = harness
		.results()
		.map(({ text }) => text)
		.join("\n");
	assert.match(answer, /"ok":true/);
	assert.match(answer, /"wrong":"e"/);
	assert.match(answer, /"labels":\["Shop","API"\]/);
	assert.match(answer, /never closed \(line 1/);
	assert.deepEqual(harness.errors, []);
});
