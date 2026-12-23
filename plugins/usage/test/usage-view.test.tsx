import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, deny } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { fireEvent, waitFor } from "@testing-library/dom";
import { emptyTotals, type Range, type Report, SessionUsage, type Totals, UsageReports } from "../contract.ts";
import { SessionUsageView } from "../pane.tsx";
import usageWeb from "../web.tsx";

const pi = ids.workspace("pi");
const PI_KIND = "pi.things.pi";

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

const spent: Totals = {
	input: 2_000,
	output: 1_500,
	cacheRead: 6_000,
	cacheWrite: 2_000,
	reasoning: 0,
	total: 11_500,
	cost: 6,
};
const unpriced: Totals = { ...emptyTotals(), input: 500, output: 50, total: 550 };

function reportOf(range: Range, budget: number | null): Report {
	return {
		range,
		unit: range === "all" ? "month" : "day",
		buckets:
			range === "all"
				? [{ start: "2026-12", cost: 6, tokens: 12_050 }]
				: [
						{ start: "2026-12-22", cost: 2, tokens: 4_000 },
						{ start: "2026-12-23", cost: 4, tokens: 8_050 },
					],
		totals: { ...spent, input: 2_500, output: 1_550, total: 12_050 },
		undated: range === "all" ? { ...emptyTotals(), input: 100, total: 100, cost: 1 } : emptyTotals(),
		rebilled: { times: 3, tokens: 90_000, cost: 0.75 },
		causes: [
			{ cause: "idle", rebilled: { times: 2, tokens: 60_000, cost: 0.5 } },
			{ cause: "model", rebilled: { times: 1, tokens: 30_000, cost: 0.25 } },
		],
		providers: [
			{
				provider: "anthropic",
				kind: "pi.providers.anthropic",
				name: "Anthropic",
				totals: spent,
				models: [
					{ model: "sonnet", totals: { ...spent, cost: 4 } },
					{ model: "opus", totals: { ...emptyTotals(), total: 700, cost: 2 } },
				],
			},
			{ provider: "", kind: "", name: "", totals: unpriced, models: [{ model: "classify", totals: unpriced }] },
		],
		workspaces: [
			{ workspace: pi, kind: PI_KIND, name: "Root", depth: 0, sessions: 2, exists: true, totals: spent },
			{ workspace: "gone", kind: "", name: "Website", depth: 1, sessions: 1, exists: false, totals: spent },
		],
		sessions: [
			{
				session: ids.workspace("session"),
				name: "Fix header",
				place: { kind: PI_KIND, name: "Root" },
				exists: true,
				totals: spent,
			},
			{ session: "deleted", name: "", place: { kind: "", name: "Website" }, exists: false, totals: unpriced },
		],
		month: {
			month: "2026-12",
			daysInMonth: 31,
			days: [...Array<number>(21).fill(0), 2, 4],
			spent: 6,
			projected: 30,
			budget,
		},
		trackingSince: "2026-12-22",
	};
}

let page: PageStandIns | undefined;

async function startUsagePage({ isOwner = true, empty = false } = {}) {
	const budgets: (number | null)[] = [];
	const ranges: Range[] = [];
	page = await pageStandIns(
		{
			as: { person: ids.person(isOwner ? "owner" : "viewer"), name: isOwner ? "Owner" : "Viewer", owner: isOwner },
			tree: { workspace: pi, kind: ids.kind(PI_KIND), name: "Root" },
			serve: [
				{
					serve: (host) => {
						host.serve(
							UsageReports,
							(_params, _principal, _admitted, self) => {
								const revision = self.writable(0);
								return {
									revision: self.derive([revision], ([value]) => value),
									report: async ({ range }) => {
										ranges.push(range);
										const report = reportOf(range, budgets.at(-1) ?? null);
										return empty ? { ...report, totals: emptyTotals() } : report;
									},
									setBudget: async ({ monthly }) => {
										budgets.push(monthly);
										revision.set(revision.value + 1);
										return null;
									},
								};
							},
							{ admit: () => constant(isOwner ? allow({}) : deny("usage: owner only")) },
						);
					},
				},
			],
			builtIns: ["things", "chrome", "commands", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.usage", facet: usageWeb }],
			address: "/?app=rcarmo.usage.app",
		},
		context,
	);
	page.render(<Root />);
	return { page, budgets, ranges };
}

function find<E extends Element = HTMLElement>(selector: string): E {
	const element = document.querySelector<E>(selector);
	assert.ok(element !== null, `no ${selector}`);
	return element;
}

const textOf = (selector: string) => find(selector).textContent ?? "";

beforeEach(() => {
	page = undefined;
});

afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

it("shows totals, providers, workspaces and sessions, and asks again for another period", async () => {
	const { page: shown, ranges } = await startUsagePage();
	await waitFor(() => find('[data-usage-report="30d"]'));

	assert.match(textOf('[data-usage-tile="Cost"]'), /\$6\.00/);
	assert.match(textOf('[data-usage-tile="Cache hit rate"]'), /57\.1%/);
	assert.match(textOf('[data-usage-provider="Anthropic"]'), /60%\$6\.00/);
	assert.match(textOf('[data-usage-provider="Tools"]'), /No price/);
	assert.match(textOf('[data-usage-workspace="Root"]'), /^Global/);
	assert.ok(find('[data-usage-workspace="Website"]').querySelector("a") === null);
	assert.ok(find('[data-usage-session="Fix header"]').querySelector("a[href]") !== null);
	assert.match(textOf('[data-usage-session=""]'), /^Deleted session/);
	assert.equal(document.querySelectorAll("[data-usage-column]").length, 2);
	assert.ok(document.querySelector("[data-usage-undated]") === null);

	fireEvent.click(find('[data-usage-range="all"]'));
	await waitFor(() => find('[data-usage-report="all"]'));
	assert.deepEqual([ranges[0], ranges.at(-1)], ["30d", "all"]);
	assert.match(textOf("[data-usage-undated]"), /\$1\.00/);
	assert.deepEqual(shown.errors, []);
});

it("shows what cache misses cost by cause, and no chart for a single day", async () => {
	const { page: shown } = await startUsagePage();
	await waitFor(() => find('[data-usage-report="30d"]'));
	assert.match(textOf('[data-usage-tile="Cache re-billed"]'), /\$0\.75.*3 times, 90K tokens/);
	assert.match(textOf('[data-usage-cause="idle"]'), /^Cache expired while idle260K\$0\.50/);
	assert.match(textOf('[data-usage-cause="model"]'), /^Model switched130K\$0\.25/);
	fireEvent.click(find('[data-usage-range="today"]'));
	await waitFor(() => find('[data-usage-report="today"]'));
	assert.ok(document.querySelector('[data-usage-chart="cost"]') === null);
	assert.deepEqual(shown.errors, []);
});

it("filters providers by name or by model, and sums only the models that match", async () => {
	const { page: shown } = await startUsagePage();
	await waitFor(() => find('[data-usage-provider="Tools"]'));
	const filter = (value: string) =>
		fireEvent.change(find('input[placeholder="Filter providers and models"]'), { target: { value } });
	filter("opus");
	await waitFor(() => assert.ok(document.querySelector('[data-usage-provider="Tools"]') === null));
	assert.match(textOf('[data-usage-provider="Anthropic"]'), /\$2\.00/);
	filter("anthropic");
	await waitFor(() => assert.match(textOf('[data-usage-provider="Anthropic"]'), /\$6\.00/));
	filter("mistral");
	await waitFor(() => assert.match(textOf('[data-usage-report="30d"]'), /No provider or model matches/));
	filter("");
	await waitFor(() => find('[data-usage-provider="Tools"]'));
	assert.deepEqual(shown.errors, []);
});

it("reads the charts with the arrow keys", async () => {
	const { page: shown } = await startUsagePage();
	await waitFor(() => find('[data-usage-report="30d"]'));
	const chart = find('[data-usage-chart="cost"] [role="slider"]');
	assert.ok(document.querySelector("[data-usage-tooltip]") === null);

	fireEvent.focusIn(chart);
	await waitFor(() => assert.match(textOf("[data-usage-tooltip]"), /Dec 23, 2026\$4\.00/));
	fireEvent.keyDown(chart, { key: "ArrowLeft" });
	await waitFor(() => assert.match(textOf("[data-usage-tooltip]"), /Dec 22, 2026\$2\.00/));
	assert.match(chart.getAttribute("aria-valuetext") ?? "", /Dec 22, 2026/);
	fireEvent.focusOut(chart);
	await waitFor(() => assert.ok(document.querySelector("[data-usage-tooltip]") === null));
	assert.deepEqual(shown.errors, []);
});

it("sets, checks and clears the monthly budget", async () => {
	const { page: shown, budgets } = await startUsagePage();
	await waitFor(() => find('[data-usage-budget="none"]'));
	const enter = (value: string) => fireEvent.change(find("[data-usage-budget-input]"), { target: { value } });
	const save = () => find<HTMLButtonElement>("[data-usage-budget-save]");

	enter("lots");
	await waitFor(() => assert.equal(save().disabled, true));
	for (const refused of ["0x10", "1e3", "12,50", "0", "-5"]) {
		enter("7");
		await waitFor(() => assert.equal(save().disabled, false));
		enter(refused);
		await waitFor(() => assert.equal(save().disabled, true, refused));
	}
	for (const [budget, state] of [
		["5", "budgetOver"],
		["20", "budgetOverSoon"],
		["1,000", "budgetWithin"],
		["", "none"],
	] as const) {
		enter(budget);
		await waitFor(() => assert.equal(save().disabled, false));
		fireEvent.click(save());
		await waitFor(() => find(`[data-usage-budget="${state}"]`));
		assert.equal(document.querySelector("[data-usage-budget-line]") === null, budget === "");
	}
	assert.deepEqual(budgets, [5, 20, 1_000, null]);
	assert.deepEqual(shown.errors, []);
});

it("says so when a period has no usage", async () => {
	const { page: shown } = await startUsagePage({ empty: true });
	await waitFor(() => assert.match(textOf('[data-usage-report="30d"]'), /No usage in this period/));
	assert.ok(document.querySelector('[data-usage-chart="cost"]') === null);
	assert.deepEqual(shown.errors, []);
});

it("shows only a notice to someone who isn't the owner", async () => {
	const { page: shown, ranges } = await startUsagePage({ isOwner: false });
	await waitFor(() => assert.match(textOf('[data-usage-app="unavailable"]'), /Only the Pi owner/));
	assert.ok(document.querySelector("[data-usage-budget-input]") === null);
	assert.deepEqual(ranges, []);
	assert.deepEqual(shown.errors, []);
});

async function startPane({ admitted = true } = {}) {
	const report = reportOf("all", null);
	const at = Date.UTC(2026, 11, 23, 12);
	const rebill = { id: "1:9", at, provider: "anthropic", model: "sonnet", tokens: 60_000, cost: 0.5, gap: 720_000 };
	page = await pageStandIns(
		{
			as: { person: ids.person("viewer"), name: "Viewer", owner: false },
			tree: { workspace: pi, kind: ids.kind(PI_KIND), name: "Root" },
			serve: [
				{
					serve: (host) => {
						host.serve(
							SessionUsage,
							(_params, _principal, _admitted, self) => ({
								revision: self.derive([self.writable(0)], ([value]) => value),
								report: async ({ range }) => ({
									range,
									totals: report.totals,
									undated: emptyTotals(),
									rebilled: { times: 1, tokens: 60_000, cost: 0.5 },
									rebills: [{ ...rebill, cause: "idle" as const }],
									providers: report.providers,
									trackingSince: report.trackingSince,
								}),
							}),
							{ admit: () => constant(admitted ? allow({}) : deny("usage: no access to this session")) },
						);
					},
				},
			],
			builtIns: ["things", "chrome", "commands", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.usage", facet: usageWeb }],
			address: "/",
		},
		context,
	);
	page.render(<SessionUsageView session={ids.session("s1")} />);
	return page;
}

it("shows a session's own usage and each cache miss in its pane", async () => {
	const shown = await startPane();
	await waitFor(() => find('[data-usage-report="all"]'));
	assert.match(textOf('[data-usage-rebill="idle"]'), /sonnet, 12 minutes after the last request60K\$0\.50/);
	find('[data-usage-provider="Anthropic"]');
	fireEvent.click(find('[data-usage-range="today"]'));
	await waitFor(() => find('[data-usage-report="today"]'));
	assert.deepEqual(shown.errors, []);
});

it("says so in the pane when the session isn't the reader's to see", async () => {
	const shown = await startPane({ admitted: false });
	await waitFor(() => assert.match(textOf('[data-usage-pane="unavailable"]'), /Only people with access/));
	assert.ok(document.querySelector("[data-usage-report]") === null);
	assert.deepEqual(shown.errors, []);
});
