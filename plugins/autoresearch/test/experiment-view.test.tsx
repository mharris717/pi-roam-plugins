import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type EpochMs, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { type Experiment, ExperimentKind, ExperimentView, type Trial } from "../contract.ts";
import autoresearchWeb from "../web.tsx";

const pi = ids.workspace("pi");
const parser = ids.thing("e1", ExperimentKind);
const REFUSED = { namespace: "rcarmo.autoresearch", key: "trialRunning", params: [] };
const COMMIT = "1111111111111111111111111111111111111111";

const EXPERIMENT: Experiment = {
	objective: "Make the parser faster without changing its output.",
	command: "sh bench.sh",
	checks: "sh check.sh",
	metric: { name: "parse_ms", unit: "ms", direction: "lower" },
	samples: 3,
	minImprovement: 5,
	confirm: true,
	guards: [{ name: "rss_mb", direction: "lower", limit: 55 }],
	scope: ["src"],
	protect: ["bench.sh", "check.sh"],
	maxTrials: 25,
	timeoutSeconds: 60,
	machine: "m1",
	repository: "/repo",
	folder: "/repo/.autoresearch/parser-1",
	subfolder: "",
	branch: "autoresearch/parser-1",
	base: COMMIT,
	status: "running",
	stoppedBy: "nobody",
	summary: "",
	baseline: 100,
	best: 80,
	bestRuns: [79, 80, 81],
	drifts: [],
	bestSpread: 1.5,
	bestTrial: 1,
	commit: COMMIT,
	trials: 3,
	waiting: false,
	folderRemoved: false,
	running: null,
};

function trial(number: number, fields: Partial<Trial>): Trial {
	return {
		trial: number,
		hypothesis: "",
		outcome: "reverted",
		value: null,
		spread: 0,
		secondary: [],
		detail: "",
		commit: "",
		seconds: 1,
		note: "",
		at: (1_700_000_000_000 + number) as EpochMs,
		...fields,
	};
}

const TRIALS: Trial[] = [
	trial(0, { outcome: "baseline", value: 100, commit: COMMIT }),
	trial(1, {
		hypothesis: "Cache the tokens",
		outcome: "kept",
		value: 80,
		spread: 1.5,
		note: "The cache hits often.",
		commit: COMMIT,
	}),
	trial(2, { hypothesis: "Inline the scanner", value: 120, secondary: [{ name: "rss_mb", value: 42 }] }),
	trial(3, { hypothesis: "Drop the checks", outcome: "failed", detail: "The benchmark ended with exit code 1." }),
];

function Page() {
	return <PageView current page={usePageView()} />;
}

/** What only an agent calls. */
const notOnThePage = async (): Promise<never> => {
	throw invalid("args", "autoresearch: the page doesn't call this");
};

let page: PageStandIns;
let refusing: boolean;
let experiment: ReturnType<typeof standInValue<Experiment>>;
let trials: ReturnType<typeof standInValue<Trial[]>>;

beforeEach(async () => {
	refusing = false;
	experiment = standInValue<Experiment>(EXPERIMENT);
	trials = standInValue<Trial[]>(TRIALS);
	const turn = (fields: Partial<Experiment>) => {
		if (refusing) throw invalid("args", "autoresearch: a trial is running", { message: REFUSED });
		experiment.set({ ...experiment.value, ...fields });
		return experiment.value;
	};
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: parser, kind: ExperimentKind.name, name: "Parser", ticks: ["read", "write"] }],
			},
			serve: [
				standIn(ExperimentKind, ({ self }) => ({
					experiment: () => experiment.watch(self),
					trials: () => trials.watch(self),
					stopLoop: async () => turn({ status: "stopped", stoppedBy: "person" }),
					resumeLoop: async () => turn({ status: "running", stoppedBy: "nobody", waiting: false }),
					beginTrial: notOnThePage,
					finishTrial: notOnThePage,
					abandonTrial: notOnThePage,
					writeNote: notOnThePage,
					turnEnded: notOnThePage,
					setLimits: notOnThePage,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.autoresearch", facet: autoresearchWeb }],
			address: `/w/${pi}/t/${parser}?view=${ExperimentView}`,
		},
		context,
	);
	page.render(<Page />);
	await page.screen.findByText(EXPERIMENT.objective);
});
afterEach(() => page.close(context));

const row = (number: number) => {
	const found = document.querySelector<HTMLElement>(`[data-autoresearch-trial="${number}"]`);
	assert.ok(found !== null, `trial ${number}'s row`);
	return within(found);
};

it("shows the scorecard, and every trial with its outcome, newest first", () => {
	page.screen.getByText("80 ms", { selector: "dd" });
	page.screen.getByText("3 of 25");
	page.screen.getByText("1 kept");
	page.screen.getByText(
		"Median of 3 runs, at least 5% better than the best and beyond the noise. What looks like a gain is measured again beside the best.",
	);
	page.screen.getByText("rss_mb at most 55");
	page.screen.getByText("bench.sh, check.sh");
	row(1).getByText("Kept");
	row(1).getByText("± 1.5");
	row(1).getByText("The cache hits often.");
	row(2).getByText("Reverted");
	row(2).getByText("rss_mb 42");
	row(3).getByText("Failed");
	row(3).getByText("The benchmark ended with exit code 1.");
	const order = [...document.querySelectorAll("[data-autoresearch-trial]")].map((each) =>
		each.getAttribute("data-autoresearch-trial"),
	);
	assert.deepEqual(order, ["3", "2", "1", "0"]);
	assert.deepEqual(page.errors, []);
});

it("steps through the chart's trials from the keyboard", async () => {
	const chart = page.screen.getByRole("slider");
	chart.focus();
	await page.user.keyboard("{Home}");
	assert.match(chart.getAttribute("aria-valuetext") ?? "", /Baseline/);
	await page.user.keyboard("{ArrowRight}");
	assert.match(chart.getAttribute("aria-valuetext") ?? "", /Cache the tokens/);
});

it("follows a trial live: under way, then recorded", async () => {
	experiment.set({
		...EXPERIMENT,
		running: { trial: 4, hypothesis: "Skip blanks", startedAt: 1_700_000_001_000 as EpochMs },
	});
	await page.screen.findByText("Trial 4 is running: Skip blanks");
	trials.set([...TRIALS, trial(4, { hypothesis: "Skip blanks", outcome: "kept", value: 60 })]);
	experiment.set({ ...EXPERIMENT, best: 60, bestTrial: 4, trials: 4 });
	await page.screen.findByText("60 ms", { selector: "dd" });
	row(4).getByText("Kept");
	assert.ok(page.screen.queryByText("Trial 4 is running: Skip blanks") === null);
});

it("stops and resumes with Write, and only shows with Read alone", async () => {
	await page.user.click(page.screen.getByRole("button", { name: "Stop" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Resume" }));
	await page.screen.findByRole("button", { name: "Stop" });
	page.behavior.setTicks(parser, ["read"]);
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Stop" }) === null));
	page.screen.getByText(EXPERIMENT.objective);
	page.behavior.setTicks(parser, []);
	await waitFor(() => assert.ok(page.screen.queryByText(EXPERIMENT.objective) === null));
});

it("says when nothing works on it, and what is left after the end", async () => {
	page.screen.getByText("The agent is working on the next idea.");
	experiment.set({ ...EXPERIMENT, waiting: true });
	await page.screen.findByText("Waiting");
	page.screen.getByRole("button", { name: "Stop" });
	await page.user.click(page.screen.getByRole("button", { name: "Resume" }));
	await page.screen.findByText("Running");
	page.screen.getByText(EXPERIMENT.folder);
	experiment.set({ ...EXPERIMENT, status: "stopped", stoppedBy: "agent", folderRemoved: true });
	await page.screen.findByText("Removed. The branch stays.");
	assert.ok(page.screen.queryByText(EXPERIMENT.folder) === null);
});

it("offers no Resume once all trials are used", async () => {
	const used = { ...EXPERIMENT, trials: EXPERIMENT.maxTrials };
	experiment.set({ ...used, waiting: true });
	await page.screen.findByText("All trials are used. What was kept is on the branch below.");
	page.screen.getByRole("button", { name: "Stop" });
	assert.ok(page.screen.queryByRole("button", { name: "Resume" }) === null);
	experiment.set({ ...used, status: "stopped", stoppedBy: "agent" });
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Stop" }) === null));
	assert.ok(page.screen.queryByRole("button", { name: "Resume" }) === null);
});

it("keeps the chart's readout after a touch, until a tap elsewhere", async () => {
	const plot = document.querySelector("[data-autoresearch-chart] [role=slider] svg")!;
	const tooltip = () => document.querySelector("[data-autoresearch-tooltip]");
	const touch = { bubbles: true, pointerType: "touch", clientX: 0 };
	plot.dispatchEvent(new PointerEvent("pointerdown", touch));
	plot.dispatchEvent(new PointerEvent("pointerout", touch));
	await waitFor(() => assert.ok(tooltip() !== null));
	page.screen.getByText(EXPERIMENT.objective).dispatchEvent(new PointerEvent("pointerdown", touch));
	await waitFor(() => assert.ok(tooltip() === null));
});

it("says why Stop was refused, on the kit's error line", async () => {
	refusing = true;
	await page.user.click(page.screen.getByRole("button", { name: "Stop" }));
	await waitFor(() =>
		assert.equal(document.querySelector("[data-error-line]")?.textContent, "A trial is still running."),
	);
	page.screen.getByRole("button", { name: "Stop" });
});
