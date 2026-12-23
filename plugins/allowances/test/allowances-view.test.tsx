import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
import { type AllowanceAccount, Allowances, RailPanelPreference } from "../contract.ts";
import allowancesWeb from "../web.tsx";

const pi = ids.workspace("pi");
const ownerPerson = ids.person("owner");

const SAMPLE_ACCOUNTS: AllowanceAccount[] = [
	{
		providerId: ids.thing("codex", ModelProvider),
		accountName: "Codex Team",
		provider: "openai-codex",
		stale: false,
		error: null,
		usage: {
			plan: "team",
			checkedAt: "2026-12-23T16:00:00Z",
			allowed: true,
			limitReached: false,
			windows: [
				{
					limitName: "Codex",
					meteredFeature: null,
					kind: "primary",
					usedPercent: 44,
					durationSeconds: 18_000,
					resetsAt: "2026-12-23T20:00:00Z",
				},
			],
		},
	},
	{
		providerId: ids.thing("radius", ModelProvider),
		accountName: "Radius Credits",
		provider: "radius",
		stale: false,
		error: null,
		usage: {
			plan: null,
			checkedAt: "2026-12-23T16:00:00Z",
			allowed: null,
			limitReached: null,
			windows: [],
			balance: { currency: "USD", available: 84.2, monthSpend: 15.8 },
		},
	},
];

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

let page: PageStandIns;
let listCalls = 0;

beforeEach(async () => {
	listCalls = 0;
	page = await pageStandIns(
		{
			as: { person: ownerPerson, name: "Alex", owner: true },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
			},
			serve: [
				{
					serve: (host) => {
						host.serve(
							Allowances,
							() => ({
								list: async () => {
									listCalls++;
									return { accounts: SAMPLE_ACCOUNTS };
								},
							}),
							{ admit: () => constant(allow({})) },
						);
					},
				},
			],
			preferences: [[RailPanelPreference, true]],
			builtIns: [
				"things",
				"chrome",
				"commands",
				"preferences",
				"sessions",
				"transcript",
				"mentions",
				"layout",
				"coding",
			],
			facets: [{ name: "rcarmo.allowances", facet: allowancesWeb }],
			address: "/?modal=pi.chrome.me/allowances",
		},
		context,
	);
	page.render(<Root />);
});

afterEach(() => page.close(context));

it("renders the Allowances rail gauges and preference section without internal dialog icons, and toggles cleanly", async () => {
	await waitFor(() => {
		assert.ok(document.querySelector("[data-allowances-settings]") !== null, "renders Allowances preference section");
		const rail = document.querySelector("[data-allowances-rail]");
		assert.ok(rail !== null, "renders Allowances sidebar rail panel");
		assert.equal(rail.querySelectorAll("[data-allowance-account]").length, 2, "renders both provider accounts");
	});

	assert.ok(
		document.querySelector('[role="dialog"] [data-allowances-icon]') !== null,
		"renders AllowancesIcon on left preference tab",
	);
	assert.equal(
		document.querySelector("[data-allowances-settings] [data-allowances-icon]"),
		null,
		"omits plugin icon inside dialog content pane",
	);
	assert.equal(listCalls, 1);

	const refreshBtn = document.querySelector<HTMLButtonElement>("[data-allowances-refresh]");
	assert.ok(refreshBtn !== null);
	await page.user.click(refreshBtn);
	await waitFor(() => assert.equal(listCalls, 2, "manual refresh triggers list({ refresh: true })"));

	// Unchecking the sidebar preference hides the rail panel immediately
	const railCheckbox = document.querySelector<HTMLElement>(
		"[data-allowances-rail-checkbox][role='checkbox'], [data-allowances-rail-checkbox] [role='checkbox']",
	);
	assert.ok(railCheckbox !== null);
	await page.user.click(railCheckbox);

	await waitFor(() => {
		assert.equal(document.querySelector("[data-allowances-rail]"), null, "hides sidebar rail panel when unchecked");
	});

	assert.deepEqual(page.errors, []);
});
