import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, type KindName } from "@earendil-works/pi-roam/v1";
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

const copilotId = ids.thing("copilot", ModelProvider);
const radiusId = ids.thing("radius", ModelProvider);

const COPILOT_ACCOUNT: AllowanceAccount = {
	providerId: copilotId,
	thingKind: "pi.providers.github-copilot" as KindName,
	accountName: "GitHub Copilot",
	provider: "github-copilot",
	stale: false,
	error: null,
	usage: {
		plan: "individual_pro",
		checkedAt: "2026-12-23T16:00:00Z",
		allowed: true,
		limitReached: false,
		windows: [
			{
				limitName: "Premium requests",
				meteredFeature: null,
				kind: "primary",
				usedPercent: 35,
				durationSeconds: 2_592_000,
				resetsAt: "2027-01-01T00:00:00Z",
			},
		],
	},
};

const RADIUS_ACCOUNT: AllowanceAccount = {
	providerId: radiusId,
	thingKind: "pi.providers.radius" as KindName,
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
};

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

let page: PageStandIns | undefined;
let servedAccounts: AllowanceAccount[] = [];
let listCalls = 0;

async function startPage(accounts: AllowanceAccount[], address = "/?modal=pi.chrome.me/allowances") {
	servedAccounts = accounts;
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
								list: async ({ providerId }) => {
									listCalls++;
									const filtered =
										providerId !== undefined
											? servedAccounts.filter((a) => a.providerId === providerId)
											: servedAccounts;
									return { accounts: filtered };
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
				"providers",
				"sessions",
				"transcript",
				"mentions",
				"layout",
				"coding",
			],
			facets: [{ name: "rcarmo.allowances", facet: allowancesWeb }],
			address,
		},
		context,
	);
	page.render(<Root />);
	return page;
}

beforeEach(() => {
	page = undefined;
});

afterEach(async () => {
	if (page !== undefined) {
		await page.close(context);
		page = undefined;
	}
});

it("hides the sidebar dock and pacing legend completely when no supported provider is connected", async () => {
	const activePage = await startPage([]);
	await waitFor(() => {
		assert.ok(document.querySelector("[data-allowances-settings]") !== null);
		assert.equal(listCalls, 1);
	});

	assert.equal(document.querySelector("[data-allowances-rail]"), null, "no empty sidebar pane when 0 accounts");
	assert.equal(document.querySelector("[data-allowances-legend]"), null, "no legend when 0 accounts");
	assert.equal(document.querySelector("[data-allowances-compact]"), null, "no compact gauge when 0 accounts");
	assert.deepEqual(activePage.errors, []);
});

it("docks at the bottom of the sidebar, updates with the active chat provider, and shows a compact gauge when collapsed", async () => {
	const activePage = await startPage([RADIUS_ACCOUNT, COPILOT_ACCOUNT]);

	await waitFor(() => {
		assert.ok(document.querySelector("[data-allowances-settings]") !== null);
		const rail = document.querySelector<HTMLElement>("[data-allowances-rail]");
		assert.ok(rail !== null, "renders fixed bottom sidebar pane");
		assert.equal(rail.querySelectorAll("[data-allowance-account]").length, 2, "renders both connected providers");
		assert.ok(
			rail.querySelector("[data-allowances-legend]") !== null,
			"renders legend when window provider connected",
		);
	});

	// Verify the dock sits at the bottom of the sidebar immediately before `[data-coding-rail-foot]` (not inside scroll)
	const dock = document.querySelector<HTMLElement>("[data-coding-sidebar] [data-rcarmo-rail-dock]");
	const foot = document.querySelector<HTMLElement>("[data-coding-sidebar] [data-coding-rail-foot]");
	const slot = dock?.querySelector<HTMLElement>('[data-rcarmo-rail-slot="allowances"]') ?? null;
	assert.ok(dock !== null && foot !== null && slot !== null, "mounts bottom dock slot");
	assert.equal(dock.nextElementSibling, foot, "docks immediately above [data-coding-rail-foot]");
	assert.equal(dock.closest("[data-coding-rail-scroll]"), null, "sits outside scrolling places/sessions list");
	assert.equal(slot.style.order, "10", "reserves order 10 so CPU pane at order 20 docks below it");

	// Simulate active chat composer switching its selected model/provider to GitHub Copilot
	const fakeComposer = document.createElement("div");
	fakeComposer.setAttribute("data-focused", "");
	fakeComposer.innerHTML = `<div data-composer-root=""><span><span data-providers-name="">Claude Sonnet</span><span>(GitHub Copilot)</span></span></div>`;
	document.body.append(fakeComposer);

	await waitFor(() => {
		const rail = document.querySelector<HTMLElement>("[data-allowances-rail]")!;
		const cards = [...rail.querySelectorAll<HTMLDetailsElement>("[data-allowance-account]")];
		assert.equal(cards[0]?.dataset.allowanceAccount, copilotId, "moves active chat provider to top");
		assert.equal(cards[0]?.open, true, "expands active chat provider");
		assert.equal(cards[1]?.open, false, "collapses inactive provider in compact bottom rail");
	});

	// Collapse the desktop sidebar and verify the active allowance icon/ring gauge stays visible
	const collapseBtn = document.querySelector<HTMLElement>("[data-coding-rail-collapse]");
	assert.ok(collapseBtn !== null, "finds sidebar collapse trigger");
	await activePage.user.click(collapseBtn);

	await waitFor(() => {
		const compact = document.querySelector<HTMLElement>("[data-coding-sidebar] [data-allowances-compact]");
		assert.ok(compact !== null, "renders compact allowance gauge when sidebar is collapsed");
		assert.equal(compact.dataset.allowancesCompact, copilotId, "compact gauge tracks active chat provider");
		assert.ok(
			compact.querySelector('[data-provider-mark="github-copilot"]') !== null,
			"renders native GitHub Copilot ProviderMark inside collapsed ring gauge",
		);
	});

	// Expand sidebar again and uncheck preference -> hides sidebar pane cleanly
	await activePage.user.click(collapseBtn);
	const railCheckbox = document.querySelector<HTMLElement>(
		"[data-allowances-rail-checkbox][role='checkbox'], [data-allowances-rail-checkbox] [role='checkbox']",
	);
	assert.ok(railCheckbox !== null);
	await activePage.user.click(railCheckbox);

	await waitFor(() => {
		assert.equal(document.querySelector("[data-allowances-rail]"), null, "hides sidebar pane when unchecked");
	});

	fakeComposer.remove();
	assert.deepEqual(activePage.errors, []);
});
