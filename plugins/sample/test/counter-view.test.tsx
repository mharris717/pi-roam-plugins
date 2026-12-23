import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { CounterKind, CounterView } from "../contract.ts";
import sampleWeb from "../web.tsx";

const pi = ids.workspace("pi");
const FULL = { namespace: "rcarmo.sample", key: "full", params: [] };
const counter = ids.thing("c1", CounterKind);

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let refusing = false;
beforeEach(async () => {
	refusing = false;
	const count = standInValue<number>(0);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: counter, kind: CounterKind.name, name: "Visits", ticks: ["read", "write"] }],
			},
			serve: [
				standIn(CounterKind, ({ self }) => ({
					count: () => count.watch(self),
					increment: async () => {
						if (refusing) throw invalid("args", "counter: full", { message: FULL });
						count.set(count.value + 1);
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.sample", facet: sampleWeb }],
			address: `/w/${pi}/t/${counter}?view=${CounterView}`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

it("counts with Write, shows the count with Read alone, and is gone without a tick", async () => {
	await page.user.click(await page.screen.findByRole("button", { name: "+1" }));
	await page.screen.findByText("1");
	assert.ok(document.querySelector("[data-sample-icon]") !== null, "renders the Pi Mosaic & Wire sample icon");
	page.behavior.setTicks(counter, ["read"]);
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "+1" }) === null));
	page.behavior.setTicks(counter, []);
	await waitFor(() => assert.ok(page.screen.queryByText("1") === null));
	assert.deepEqual(page.errors, []);
});

it("says why +1 was refused, on the kit's error line", async () => {
	refusing = true;
	await page.user.click(await page.screen.findByRole("button", { name: "+1" }));
	await waitFor(() => assert.ok(document.querySelector("[data-error-line]") !== null, "the refusal's line"));
	assert.equal(document.querySelector("[data-counter-count]")?.textContent, "0", "nothing counted");
});
