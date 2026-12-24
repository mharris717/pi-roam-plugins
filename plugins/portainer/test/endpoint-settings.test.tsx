// The endpoint's Settings part on page stand-ins: what it says about the key, when it warns that a change forgets it, and
// what a role that may not edit sees.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { EndpointKind, type Health } from "../contract.ts";
import portainerWeb from "../web.tsx";

const pi = ids.workspace("pi");
const endpoint = ids.thing("e1", EndpointKind);
const HEALTH: Health = { status: "ok", version: "2.45.6", environments: 1, message: null, checkedAt: null };

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let saved: object[];
let refusing: boolean;

beforeEach(async () => {
	saved = [];
	refusing = false;
	const answer = async () => ({ result: null });
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: endpoint, kind: EndpointKind.name, name: "Fleet", ticks: ["read", "edit"] }],
			},
			serve: [
				standIn(EndpointKind, ({ self }) => ({
					url: () => standInValue<string>("https://portainer.example:9443").watch(self),
					allowInsecureTls: () => standInValue<boolean>(false).watch(self),
					hasKey: () => standInValue<boolean>(true).watch(self),
					health: () => standInValue<Health>(HEALTH).watch(self),
					check: async () => HEALTH,
					look: answer,
					examine: answer,
					run: answer,
					send: async () => ({ status: 200, body: null }),
					configure: async (change) => {
						if (refusing) throw invalid("args", "That isn't an address.");
						saved.push(change);
						return HEALTH;
					},
					clearKey: async () => null,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.portainer", facet: portainerWeb }],
			address: `/w/${pi}/t/${endpoint}/settings`,
		},
		context,
	);
	page.render(<Page />);
	await waitFor(() => assert.ok(find("settings") !== null));
});
afterEach(() => page.close(context));

const find = (name: string) => document.querySelector(`[data-portainer-${name}]`);
const input = (name: string) => {
	const found = find(name);
	return (found instanceof HTMLInputElement ? found : found?.querySelector("input")) as HTMLInputElement;
};

it("never shows the saved key, and says when a change forgets it", async () => {
	assert.equal(input("key").value, "");
	assert.ok(find("forgets") === null);
	await page.user.clear(input("url"));
	await page.user.type(input("url"), "https://other.example");
	await waitFor(() => assert.ok(find("forgets") !== null));
	await page.user.type(input("key"), "ptr_new");
	await waitFor(() => assert.ok(find("forgets") === null, "a new key goes with the new address"));
	await page.user.click(page.screen.getByRole("button", { name: "Save" }));
	await waitFor(() =>
		assert.deepEqual(saved, [{ url: "https://other.example", allowInsecureTls: false, key: "ptr_new" }]),
	);
	await waitFor(() => assert.equal(input("key").value, ""));
	assert.deepEqual(page.errors, []);
});

it("says why a change was refused and keeps what was typed", async () => {
	refusing = true;
	await page.user.type(input("url"), "x");
	await page.user.click(page.screen.getByRole("button", { name: "Save" }));
	await waitFor(() => assert.ok(document.querySelector("[data-error-line]") !== null));
	assert.equal(input("url").value, "https://portainer.example:9443x");
});

it("only shows the connection to a role that may not edit", async () => {
	page.behavior.setTicks(endpoint, ["read"]);
	await waitFor(() => assert.ok(find("settings") === null));
	assert.ok(find("health") !== null && find("key") === null && find("save") === null);
});
