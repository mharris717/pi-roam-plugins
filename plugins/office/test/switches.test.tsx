// The document tools' switches in Settings: turned with Edit, shown alone with Read, and a refusal in its words.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { OfficeToolsKind } from "../contract.ts";
import officeWeb from "../web.tsx";

const pi = ids.workspace("pi");
const tools = ids.thing("o1", OfficeToolsKind);

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let refusing: boolean;
beforeEach(async () => {
	refusing = false;
	const disabled = standInValue<("inspect" | "read" | "cells" | "write_xlsx" | "write_docx" | "manage")[]>([]);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: tools, kind: OfficeToolsKind.name, name: "Office", ticks: ["read", "edit"] }],
			},
			serve: [
				standIn(OfficeToolsKind, ({ self }) => ({
					disabled: () => disabled.watch(self),
					switchTool: async ({ tool, on }) => {
						if (refusing) throw invalid("args", "office: not now");
						disabled.set(on ? disabled.value.filter((one) => one !== tool) : [...disabled.value, tool]);
						return disabled.value;
					},
				})),
			],
			builtIns: [
				"things",
				"chrome",
				"commands",
				"sign-in",
				"mentions",
				"sessions",
				"files",
				"harness",
				"transcript",
				"preferences",
			],
			facets: [{ name: "rcarmo.office", facet: officeWeb }],
			address: `/w/${pi}/t/${tools}/-/~settings`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

const row = (name: RegExp) => page.screen.findByRole("switch", { name });

it("turns a tool off and on with Edit", async () => {
	const write = await row(/Write Excel files/);
	assert.equal(write.getAttribute("aria-checked"), "true");
	await page.user.click(write);
	await waitFor(() => assert.equal(write.getAttribute("aria-checked"), "false"));
	await page.user.click(write);
	await waitFor(() => assert.equal(write.getAttribute("aria-checked"), "true"));
});

it("shows the switches to who may only read them, and lets none be turned", async () => {
	await row(/Write Excel files/);
	page.behavior.setTicks(tools, ["read"]);
	await waitFor(async () => {
		const write = await row(/Write Excel files/);
		assert.ok(write.getAttribute("aria-disabled") === "true" || write.hasAttribute("disabled"));
		assert.equal(write.getAttribute("aria-checked"), "true");
	});
});

it("says a refusal and leaves the switch as it was", async () => {
	refusing = true;
	const write = await row(/Write Word files/);
	await page.user.click(write);
	await page.screen.findByRole("alert");
	assert.equal(write.getAttribute("aria-checked"), "true");
});
