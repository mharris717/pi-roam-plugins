// The tools as a real session's agent gets them: a whole Pi Roam server with the real `pi.secrets`, one session's worker,
// and a scripted model that runs Code Mode against a stand-in Portainer.

import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { type EndpointId, EndpointKind } from "../contract.ts";
import { fakePortainer, KEY, SECRET } from "./fake-portainer.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
	for (const clean of cleanups.splice(0).reverse()) await clean();
});

it("lets a session's agent read an endpoint from above, and operate one of its own", async () => {
	const portainer = await fakePortainer();
	cleanups.push(() => portainer.close());
	const directory = await mkdtemp(join(tmpdir(), "portainer-agent-"));
	cleanups.push(() => rm(directory, { recursive: true, force: true }));
	// Built from a folder of its own, as an installed plugin is: not inside a repository with its own `node_modules`.
	const plugin = join(directory, "portainer");
	await cp(ROOT, plugin, { recursive: true, filter: (path) => !path.includes("node_modules") });

	const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	cleanups.push(() => server.close(context));
	const harness = await testHarness(server, { plugins: [plugin] }, context);
	cleanups.push(() => harness.close(context));
	const client = await server.client(await owner(server, context), context);

	const make = async (workspace: WorkspaceId | typeof PI_WORKSPACE): Promise<EndpointId> => {
		const place = client.hold(Workspace, { workspace }, context);
		const { thing } = await place.makeThing!(
			{ kind: EndpointKind.name, name: "Fleet", input: { url: portainer.url } },
			context,
		);
		const endpoint = client.hold(EndpointKind.contract, { workspace, thing }, context);
		const health = await endpoint.configure!({ url: portainer.url, allowInsecureTls: false, key: KEY }, context);
		assert.equal(health.status, "ok");
		return thing as EndpointId;
	};
	const above = await make(PI_WORKSPACE);
	const own = await make(harness.workspace);

	const script = `
		const call = async (name, args) => {
			try {
				return (await tools["rcarmo__portainer__endpoint__" + name](args)).result;
			} catch (error) {
				return "refused: " + error.message;
			}
		};
		return {
			containers: (await call("container_list", { endpoint: "${above}" })).map((row) => row.name),
			file: (await call("stack_file", { endpoint: "${above}", stack: "blog" })).variableNames,
			above: await call("container_restart", { endpoint: "${above}", container: "proxy" }),
			own: (await call("container_restart", { endpoint: "${own}", container: "proxy" })).state,
			raw: await call("request", { endpoint: "${own}", method: "GET", path: "/api/users" }),
		};`;
	harness.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code: script })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done"),
	]);
	await harness.ask("Restart the proxy", context);

	const text = harness.results().at(-1)?.text ?? "";
	const answer = JSON.parse(text.slice(text.indexOf("{")));
	assert.deepEqual(answer.containers, ["blog-web-1", "portainer", "proxy", "svc.1.abc"]);
	assert.deepEqual(answer.file, ["DB_PASSWORD"]);
	assert.match(answer.above, /refused: .*not operate it/);
	assert.equal(answer.own, "running");
	assert.match(answer.raw, /refused: .*not request it/);
	assert.ok(!text.includes(KEY) && !text.includes(SECRET));
	assert.equal(portainer.seen.filter(({ path }) => path.endsWith("/restart")).length, 1);
	assert.match(harness.sections().get("codemode") ?? "", /rcarmo__portainer__endpoint/);
});
