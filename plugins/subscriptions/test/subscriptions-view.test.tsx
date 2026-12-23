import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, type KindName } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
import { RailPanelPreference, type SubscriptionAccount, Subscriptions } from "../contract.ts";
import subscriptionsWeb from "../web.tsx";

const pi = ids.workspace("pi");
const ownerPerson = ids.person("owner");

const copilotId = ids.thing("copilot", ModelProvider);
const radiusId = ids.thing("radius", ModelProvider);

const COPILOT_ACCOUNT: SubscriptionAccount = {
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

const RADIUS_ACCOUNT: SubscriptionAccount = {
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
let servedAccounts: SubscriptionAccount[] = [];
let listCalls = 0;

async function startPage(accounts: SubscriptionAccount[], address = "/?modal=pi.chrome.me/subscriptions") {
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
							Subscriptions,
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
			facets: [{ name: "rcarmo.subscriptions", facet: subscriptionsWeb }],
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

it("hides the sidebar dock, footer gauge, and pacing legend when no supported provider is connected", async () => {
	const activePage = await startPage([]);
	await waitFor(() => {
		assert.ok(document.querySelector("[data-subscriptions-settings]") !== null);
		assert.equal(listCalls, 1);
	});

	assert.equal(document.querySelector("[data-subscriptions-rail]"), null, "no empty sidebar pane when 0 accounts");
	assert.equal(document.querySelector("[data-subscriptions-legend]"), null, "no legend when 0 accounts");
	assert.equal(document.querySelector("[data-subscriptions-foot-gauge]"), null, "no footer gauge when 0 accounts");
	assert.deepEqual(activePage.errors, []);
});

it("docks at the bottom of the sidebar, mounts a permanent rich-popover gauge beside Inbox, tracks the active chat provider, and stays visible when collapsed", async () => {
	const activePage = await startPage([RADIUS_ACCOUNT, COPILOT_ACCOUNT]);

	await waitFor(() => {
		assert.ok(document.querySelector("[data-subscriptions-settings]") !== null);
		const rail = document.querySelector<HTMLElement>("[data-subscriptions-rail]");
		assert.ok(rail !== null, "renders fixed bottom sidebar pane");
		assert.equal(rail.querySelectorAll("[data-subscription-account]").length, 2, "renders both connected providers");
		assert.ok(
			rail.querySelector("[data-subscriptions-legend]") !== null,
			"renders legend when window provider connected",
		);
	});

	// Verify the dock sits at the bottom of the sidebar immediately before `[data-coding-rail-foot]` (outside scroll)
	const dock = document.querySelector<HTMLElement>("[data-coding-sidebar] [data-rcarmo-rail-dock]");
	const foot = document.querySelector<HTMLElement>("[data-coding-sidebar] [data-coding-rail-foot]");
	const slot = dock?.querySelector<HTMLElement>('[data-rcarmo-rail-slot="subscriptions"]') ?? null;
	assert.ok(dock !== null && foot !== null && slot !== null, "mounts bottom dock slot");
	assert.equal(dock.nextElementSibling, foot, "docks immediately above [data-coding-rail-foot]");
	assert.equal(dock.closest("[data-coding-rail-scroll]"), null, "sits outside scrolling places/sessions list");
	assert.equal(slot.style.order, "10", "reserves order 10 so CPU pane at order 20 docks below it");

	// Verify permanent gauge sits inside `[data-coding-rail-foot]` directly beside `[data-coding-inbox-entry]`
	const footSlot = foot.querySelector<HTMLElement>("[data-rcarmo-foot-gauge-slot]");
	const inboxEntry = foot.querySelector<HTMLElement>("[data-coding-inbox-entry]");
	assert.ok(footSlot !== null && inboxEntry !== null, "mounts permanent footer gauge slot beside Inbox");
	assert.equal(footSlot.nextElementSibling, inboxEntry, "stands immediately before Inbox icon");

	// Simulate active chat composer switching its selected model/provider to GitHub Copilot
	const fakeComposer = document.createElement("div");
	fakeComposer.setAttribute("data-focused", "");
	fakeComposer.innerHTML = `<div data-composer-root=""><span><span data-providers-name="">Claude Sonnet</span><span>(GitHub Copilot)</span></span></div>`;
	document.body.append(fakeComposer);

	await waitFor(() => {
		const rail = document.querySelector<HTMLElement>("[data-subscriptions-rail]")!;
		const cards = [...rail.querySelectorAll<HTMLDetailsElement>("[data-subscription-account]")];
		assert.equal(cards[0]?.dataset.subscriptionAccount, copilotId, "moves active chat provider to top");
		assert.equal(cards[0]?.open, true, "expands active chat provider");
		assert.equal(cards[1]?.open, false, "collapses inactive provider in compact bottom rail");
		const footGauge = foot.querySelector<HTMLButtonElement>("[data-subscriptions-foot-gauge]");
		assert.equal(
			footGauge?.dataset.subscriptionsFootGauge,
			copilotId,
			"updates permanent footer gauge to active provider",
		);
	});

	// Click the permanent footer gauge to open the rich Context/Cache-style Popover
	const footGaugeBtn = foot.querySelector<HTMLButtonElement>("[data-subscriptions-foot-gauge]")!;
	await activePage.user.click(footGaugeBtn);

	await waitFor(() => {
		const pop = document.querySelector<HTMLElement>("[data-subscriptions-popover]");
		assert.ok(pop !== null, "opens rich detail popover from permanent footer gauge");
		assert.ok(
			pop.querySelector("[data-subscriptions-headline]")?.textContent?.includes("65% left"),
			"renders headline remaining percentage in rich popover",
		);
		assert.equal(
			pop.querySelectorAll("[data-subscriptions-pop-account]").length,
			2,
			"renders rich breakdown sections for connected accounts",
		);
	});

	// Collapse the desktop sidebar and verify the permanent gauge beside Inbox remains visible
	const collapseBtn = document.querySelector<HTMLElement>("[data-coding-rail-collapse]");
	assert.ok(collapseBtn !== null, "finds sidebar collapse trigger");
	await activePage.user.click(collapseBtn);

	await waitFor(() => {
		assert.equal(
			document.querySelector("[data-subscriptions-rail]"),
			null,
			"hides expanded pane when sidebar collapsed",
		);
		const compact = document.querySelector<HTMLElement>("[data-coding-sidebar] [data-subscriptions-foot-gauge]");
		assert.ok(compact !== null, "keeps permanent footer gauge visible when sidebar is collapsed");
		assert.equal(compact.dataset.subscriptionsFootGauge, copilotId, "tracks active chat provider when collapsed");
	});

	// Expand sidebar again and uncheck preference -> hides bottom pane while keeping permanent gauge beside Inbox!
	await activePage.user.click(collapseBtn);
	const railCheckbox = document.querySelector<HTMLElement>(
		"[data-subscriptions-rail-checkbox][role='checkbox'], [data-subscriptions-rail-checkbox] [role='checkbox']",
	);
	assert.ok(railCheckbox !== null);
	await activePage.user.click(railCheckbox);

	await waitFor(() => {
		assert.equal(document.querySelector("[data-subscriptions-rail]"), null, "hides bottom pane when unchecked");
		assert.ok(
			document.querySelector("[data-coding-sidebar] [data-subscriptions-foot-gauge]") !== null,
			"keeps permanent gauge beside Inbox even when bottom pane is unchecked",
		);
	});

	fakeComposer.remove();
	assert.deepEqual(activePage.errors, []);
});
