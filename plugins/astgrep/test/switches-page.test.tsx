// The code tools' switches as Settings draws them: an Editor turns a tool off and on, a Viewer only sees them.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { type CODE_SWITCHES, CodeToolsKind } from "../contract.ts";
import astgrepWeb from "../web.tsx";

type Switch = (typeof CODE_SWITCHES)[number] | "manage";

const pi = ids.workspace("pi");
const tools = ids.thing("a1", CodeToolsKind);

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let switched: { readonly tool: string; readonly on: boolean }[];

beforeEach(async () => {
	switched = [];
	const disabled = standInValue<Switch[]>([]);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: tools, kind: CodeToolsKind.name, name: "AST-Grep", ticks: ["read", "edit"] }],
			},
			serve: [
				standIn(CodeToolsKind, ({ self }) => ({
					disabled: () => disabled.watch(self),
					switchTool: async ({ tool, on }) => {
						switched.push({ tool, on });
						disabled.set(on ? disabled.value.filter((name) => name !== tool) : [...disabled.value, tool]);
						return disabled.value;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.astgrep", facet: astgrepWeb }],
			address: `/w/${pi}/t/${tools}/-/~settings`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

const rewriteSwitch = () => page.screen.findByRole("switch", { name: /Rewrite matching code/ });

it("turns a tool off and on again, one switch per tool", async () => {
	await page.screen.findByRole("switch", { name: /Search code by structure/ });
	await page.screen.findByRole("switch", { name: /Check code against rules/ });
	await page.screen.findByRole("switch", { name: /Try patterns on sample code/ });
	assert.ok(document.querySelector("[data-astgrep-icon]") !== null, "draws the plugin's icon");
	await page.user.click(await rewriteSwitch());
	await waitFor(() => assert.deepEqual(switched, [{ tool: "rewrite", on: false }]));
	await page.user.click(await rewriteSwitch());
	await waitFor(() => assert.deepEqual(switched.at(-1), { tool: "rewrite", on: true }));
	assert.deepEqual(page.errors, []);
});

it("shows a Viewer the switches without letting them change one", async () => {
	await rewriteSwitch();
	page.behavior.setTicks(tools, ["read"]);
	await waitFor(() => {
		for (const control of page.screen.queryAllByRole("switch")) {
			assert.ok(control.matches(":disabled, [aria-disabled=true], [aria-readonly=true]"), control.outerHTML);
		}
	});
	await page.user.click(await page.screen.findByText("Rewrite matching code"));
	assert.deepEqual(switched, []);
	assert.deepEqual(page.errors, []);
});
