import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { NO_CHROMIUM, ROOT, type Site, startSite } from "./site.ts";

let site: Site;
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	site = await startSite();
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await site?.close();
	}
});

/** What the agents' script `code` got, as the model reads it. */
async function script(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go on.", context)).status, "done");
	return h.results().at(-1)!.text;
}

it("makes a browser, finds its way through a page and pictures it", { skip: NO_CHROMIUM }, async () => {
	const said = await script(`
		const b = tools;
		const { browser } = await b.rcarmo__browser__cdp__make({ name: "Shop", home: "${site.origin}/" });
		const before = await b.rcarmo__browser__cdp__list_tabs({ browser });
		const first = await b.rcarmo__browser__cdp__inspect({ browser });
		const opened = await b.rcarmo__browser__cdp__open({ browser, url: "${site.origin}/" });
		const refOf = (snapshot, text) => snapshot.split("\\n").find((line) => line.includes(text) && line.includes("[ref=")).match(/ref=(e\\d+)/)[1];
		const { snapshot } = await b.rcarmo__browser__cdp__inspect({ browser });
		const found = await b.rcarmo__browser__cdp__type({
			browser, ref: refOf(snapshot, '"Search"'), text: "tea", clear: true, submit: true,
		});
		const back = await b.rcarmo__browser__cdp__travel({ browser, to: "back" });
		const again = await b.rcarmo__browser__cdp__inspect({ browser });
		const two = await b.rcarmo__browser__cdp__click({ browser, at: { kind: "element", ref: refOf(again.snapshot, "Second page") } });
		const { image, width } = await b.rcarmo__browser__cdp__screenshot({ browser });
		const { met } = await b.rcarmo__browser__cdp__wait_for({ browser, text: "two" });
		await b.rcarmo__browser__cdp__press({ browser, key: "End" });
		await b.rcarmo__browser__cdp__close({ browser, tab: opened.tab });
		const after = await b.rcarmo__browser__cdp__list_tabs({ browser });
		await b.rcarmo__browser__cdp__stop({ browser });
		const stopped = await b.rcarmo__browser__cdp__list_tabs({ browser });
		return { before: before.status, first: first.title, found: found.url, back: back.title, two: two.title, met, picture: [image.mimeType, width],
			tabs: after.tabs.length, stopped: stopped.status };`);
	const answer = JSON.parse(said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1));
	assert.deepEqual(answer, {
		before: "stopped",
		first: "Shop",
		found: `${site.origin}/found?q=tea&size=1`,
		back: "Shop",
		two: "/two",
		met: true,
		picture: ["image/jpeg", 1280],
		tabs: 1,
		stopped: "stopped",
	});
});

it("tells the agent why a call was refused", async () => {
	const said = await script(`
		const { browser } = await tools.rcarmo__browser__cdp__make({ name: "Shop", home: "${site.origin}/" });
		const why = (call) => call.then(() => "no refusal", (error) => String(error.message ?? error));
		return [
			await why(tools.rcarmo__browser__cdp__close({ browser, tab: "gone" })),
			await why(tools.rcarmo__browser__cdp__navigate({ browser, url: "file:///etc/passwd" })),
		];`);
	assert.match(said, /stopped/);
	assert.match(said, /url/);
	assert.doesNotMatch(said, /no refusal/);
});
