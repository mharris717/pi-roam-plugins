import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/server";
import { kindServer, refused, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { DiagramKind } from "../contract.ts";
import { EDITOR_PATH, EDITOR_VERSION } from "../editor-address.ts";
import { drawioPlugin } from "../plugin.ts";
import drawioServer from "../server.ts";
import { connector, file, shape } from "./diagrams.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
	for (const end of cleanups.splice(0).reverse()) await end();
});

async function serving() {
	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	cleanups.push(() => server.close(context));
	return server;
}

const EDITOR = `${EDITOR_PATH}/${EDITOR_VERSION}`;

it("frames its own copy of draw.io, which connects nowhere and has no origin", async () => {
	const server = await serving();
	const at = `http://127.0.0.1:${server.port}`;
	const roam = await fetch(`${at}/`);
	assert.match(roam.headers.get("content-security-policy") ?? "", /frame-src [^;]*'self'/);

	const page = await fetch(`${at}${EDITOR}/index.html?embed=1`);
	assert.equal(page.status, 200);
	const csp = new Map(
		(page.headers.get("content-security-policy") ?? "").split("; ").map((directive) => {
			const [name = "", ...sources] = directive.split(" ");
			return [name, sources];
		}),
	);
	assert.deepEqual(csp.get("default-src"), ["'none'"]);
	assert.deepEqual(csp.get("connect-src"), ["data:", "blob:"]);
	assert.deepEqual(csp.get("frame-ancestors"), ["'self'"]);
	assert.ok(csp.get("sandbox")?.includes("allow-scripts"));
	for (const never of ["allow-same-origin", "allow-top-navigation"]) assert.ok(!csp.get("sandbox")?.includes(never));
	const html = await page.text();
	assert.doesNotMatch(html, /<script src|<link /, "the page loads nothing itself");
	assert.match(html, /piRoamFile/);
	assert.deepEqual(server.errors, []);
});

it("serves draw.io's files as the zip holds them, and nothing beside them", async () => {
	const server = await serving();
	const get = (path: string, headers = {}) => fetch(`http://127.0.0.1:${server.port}${path}`, { headers });
	const app = await get(`${EDITOR}/js/app.min.js`);
	assert.equal(app.headers.get("content-type"), "text/javascript; charset=utf-8");
	assert.match(app.headers.get("cache-control") ?? "", /immutable/);
	assert.ok(
		(await app.text()).includes(`EditorUi.VERSION="${EDITOR_VERSION}"`),
		"the address names the packed release",
	);
	const picture = await get(`${EDITOR}/images/sidebar-flowchart.png`);
	assert.deepEqual([...new Uint8Array(await picture.arrayBuffer())].slice(1, 4), [...Buffer.from("PNG")]);
	for (const none of [`${EDITOR}/nothing.js`, `${EDITOR}/js`, `${EDITOR_PATH}/1.0.0/index.html`, `${EDITOR}/LICENSE`])
		assert.equal((await get(none)).status, 404, none);
	assert.equal((await get(`${EDITOR}/..%2f..%2fserver.ts`)).status, 400);
	const elsewhere = await get(`${EDITOR}/js/main.js`, { "Sec-Fetch-Site": "cross-site" });
	assert.equal(elsewhere.status, 403, "no other site loads from here");
	assert.deepEqual(server.errors, []);
});

it("lets an Editor switch a tool, a Viewer only see it, and hides it without a role", async () => {
	const kinds = await kindServer({ name: drawioPlugin.name, root: ROOT, server: drawioServer }, DiagramKind, context);
	cleanups.push(() => kinds.close());
	const tools = await kinds.thingIn(kinds.pi, "Draw.io", { disabled: [] });
	const editor = await kinds.person("Ada");
	const viewer = await kinds.person("Vera");
	await kinds.role(kinds.pi, kinds.pi, { kind: "person", person: viewer.person }, "viewer");
	await kinds.holding(editor, kinds.pi, tools, async (held, ctx) => {
		assert.deepEqual(await held.switchTool!({ tool: "inspect", on: false }, ctx), ["inspect"]);
	});
	await kinds.holding(viewer, kinds.pi, tools, async (held) => {
		assert.deepEqual(held.disabled?.value, ["inspect"]);
		assert.equal(held.switchTool, undefined);
	});
	await kinds.role(kinds.pi, tools, { kind: "person", person: viewer.person }, "none");
	await refused(
		kinds.holding(viewer, kinds.pi, tools, async () => {}),
		"forbidden",
	);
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
