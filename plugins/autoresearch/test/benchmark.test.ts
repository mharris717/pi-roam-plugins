import assert from "node:assert/strict";
import { it } from "node:test";
import { adviceFor, LEAVE_MERGE } from "../advice.ts";
import { failed, parseMetricLine } from "../benchmark.ts";
import { plotOf, ticksFor } from "../chart.ts";
import { changePercent, type Experiment, type Trial } from "../contract.ts";
import {
	barOf,
	driftsOf,
	judge,
	type Measured,
	median,
	noiseOf,
	spreadOf,
	WITHIN_NOISE,
	worthConfirming,
} from "../judge.ts";

it("reads a metric line, colours stripped, and nothing that only looks like one", () => {
	assert.deepEqual(parseMetricLine("METRIC total_ms=12.5"), { name: "total_ms", value: 12.5 });
	assert.deepEqual(parseMetricLine("\u001b[32m  METRIC p95 = -1.5e3 \u001b[0m"), { name: "p95", value: -1500 });
	for (const line of ["METRIC ms=", "METRIC ms=1ms", "METRIC ms=NaN", "a METRIC ms=1", "METRIC a b=1", ""]) {
		assert.equal(parseMetricLine(line), undefined, line);
	}
});

it("says why a command failed with the line that names the error, or its last one", () => {
	const why = (output: string) => failed("The benchmark", { failure: "exited with 1", output });
	assert.equal(
		why("at.js:3\nTypeError: x is not a function\n    at run (at.js:3:1)\n\nNode.js v26.15.1\n"),
		"The benchmark exited with 1: TypeError: x is not a function",
	);
	assert.equal(why("one\ntwo\n"), "The benchmark exited with 1: two");
	assert.equal(why(""), "The benchmark exited with 1.");
});

it("takes the median", () => {
	assert.equal(median([9, 1, 5]), 5);
	assert.equal(median([4, 1, 2, 9]), 3);
	assert.equal(spreadOf([10, 11, 90]), 1, "one odd run doesn't count");
	assert.equal(spreadOf([7]), 0);
	assert.equal(spreadOf([0.1, 0.3]), 0.1, "without the last digits that floating point adds");
});

const LOWER = {
	bestRuns: [100],
	bestSpread: 0,
	drifts: [],
	metric: { name: "ms", unit: "", direction: "lower" as const },
	minImprovement: 5,
	guards: [],
};
const measured = (rounds: number[][], extra: Partial<Measured> = {}): Measured => ({
	rounds,
	again: [],
	simpler: false,
	secondary: [],
	...extra,
});

it("keeps what beats the best by the minimum and the noise, in the metric's direction", () => {
	assert.equal(judge(measured([[95]]), LOWER).keep, true);
	assert.equal(judge(measured([[95.1]]), LOWER).keep, false);
	assert.deepEqual(judge(measured([[110]]), LOWER), { keep: false, better: false, why: "" });
	assert.match(judge(measured([[78, 90, 102]]), LOWER).why, /within the noise/);
	assert.match(judge(measured([[90]]), { ...LOWER, bestSpread: 10 }).why, /within the noise/);

	const metric = { ...LOWER.metric, direction: "higher" as const };
	const higher = { ...LOWER, bestRuns: [-10], metric, minImprovement: 0 };
	assert.equal(judge(measured([[-9]]), higher).keep, true);
	assert.equal(judge(measured([[-10]]), higher).keep, false, "an equal value is no improvement");
	assert.match(judge(measured([[-10]], { simpler: true }), higher).why, /simpler/);
	assert.equal(judge(measured([[-11]], { simpler: true }), higher).keep, false, "simpler, but worse");
});

it("judges a gain that was measured again by how far the same code drifted", () => {
	const rename = judge(measured([[20], [24]], { again: [23] }), { ...LOWER, bestRuns: [24] });
	assert.deepEqual(rename, {
		better: false,
		keep: false,
		why: "The gain is within the noise (±4). The best until then, measured again beside it: 23.5.",
	});
	const real = judge(measured([[80], [82]], { again: [103] }), LOWER);
	assert.deepEqual(real, {
		better: true,
		keep: true,
		why: "The best until then, measured again beside it: 101.5.",
	});
	const cleanup = measured([[18.1], [17.5]], { again: [17.9], simpler: true });
	assert.equal(judge(cleanup, { ...LOWER, bestRuns: [17.2] }).keep, true, "as good within the noise");
});

it("holds a gain against the drift seen in earlier trials, not only its own", () => {
	const lucky = measured([[20.9], [21]], { again: [22.3] });
	const best = { ...LOWER, bestRuns: [22.2] };
	assert.equal(judge(lucky, best).keep, true, "two measurements that agree by chance");
	assert.match(judge(lucky, { ...best, drifts: [0.01, 0.04, 0.05] }).why, /within the noise/);
	assert.deepEqual(driftsOf(measured([[20], [21]], { again: [110] }), [100]), [0.05, 0.1]);
	assert.deepEqual(driftsOf(measured([[20]]), [100]), [], "measured once");
	assert.equal(noiseOf(measured([[20], [21]], { again: [500] })), 1, "its own, not the old best's");
});

it("says how large a gain had to be: twice the largest drift, in percent of the best", () => {
	const missed = measured([[16.8], [18.4]], { again: [20] });
	const best = { ...LOWER, bestRuns: [20], drifts: [] };
	assert.match(judge(missed, best).why, /within the noise/);
	assert.equal(barOf(missed, best), 16);
});

it("measures again only what may be a gain", () => {
	const again = (value: number, simpler = false, experiment: Partial<typeof LOWER> = {}) =>
		worthConfirming({ runs: [value], secondary: [] }, simpler, { ...LOWER, ...experiment });
	assert.deepEqual([again(99), again(101), again(101, true)], [true, false, true]);
	assert.equal(again(101, false, { bestSpread: 1 }), true, "the noise may hide a gain");
	const guards = [{ name: "mb", direction: "lower" as const, limit: 1 }];
	assert.equal(worthConfirming({ runs: [50], secondary: [] }, false, { ...LOWER, guards }), false);
});

it("keeps nothing that breaks a guard", () => {
	const experiment = {
		...LOWER,
		guards: [
			{ name: "mb", direction: "lower" as const, limit: 50 },
			{ name: "hits", direction: "higher" as const, limit: 9 },
		],
	};
	const verdict = (metrics: Record<string, number>) => {
		const secondary = Object.entries(metrics).map(([name, value]) => ({ name, value }));
		return judge(measured([[80]], { secondary }), experiment);
	};
	assert.equal(verdict({ mb: 50, hits: 9 }).keep, true);
	assert.equal(verdict({ mb: 51, hits: 9 }).why, "mb is 51, but must be at most 50.");
	assert.equal(verdict({ mb: 50, hits: 8 }).why, "hits is 8, but must be at least 9.");
	assert.match(verdict({}).why, /printed no mb/);
});

it("says when an idea repeats and when the loop is stuck", () => {
	const log = (...hypotheses: string[]) =>
		hypotheses.map(
			(hypothesis, index) => ({ trial: index + 1, hypothesis, outcome: "reverted", detail: "" }) as Trial,
		);
	const at = (trials: number) => ({ trials, bestTrial: 0 }) as Experiment;
	assert.equal(adviceFor(at(2), log("Cache tokens", "Inline it")), "");
	assert.equal(adviceFor(at(2), log("Cache tokens", "cache  tokens.")), "Trial 1 tried this already: reverted.");
	assert.match(adviceFor(at(5), log("a", "b", "c", "d", "e")), /^5 trials .* change the approach/);
	assert.match(adviceFor(at(10), log("a")), /^10 trials .* Stop with a summary/);
	assert.equal(adviceFor(at(7), [{ ...log("a")[0]!, outcome: "kept" }]), "");
});

it("asks for one more try of a gain within the noise, not for a third", () => {
	const at = {
		trials: 6,
		bestTrial: 0,
		maxTrials: 25,
		samples: 5,
		drifts: [0.01, 0.02, 0.09],
	} as unknown as Experiment;
	const trial = (n: number, detail: string) =>
		({ trial: n, hypothesis: "Hoist the regex", outcome: "reverted", detail }) as Trial;
	const unclear = `${WITHIN_NOISE} (±2).`;
	assert.match(adviceFor(at, [trial(1, unclear)]), /^This may still be a real gain\..* once more/);
	assert.equal(
		adviceFor({ ...at, maxTrials: 6 }, [trial(6, unclear)]),
		`All trials are used: \`stop\` with a summary. ${LEAVE_MERGE}`,
		"no trial is left for it",
	);
	const second = adviceFor(at, [trial(1, unclear), trial(2, unclear)]);
	assert.match(
		second,
		/^Trial 1 tried this already, and its gain was within the noise\..* 5 runs .* above about 8\.9%\. .* more `samples`/,
	);
	assert.match(
		adviceFor(at, [trial(1, unclear), trial(2, unclear)], { bar: 19.2 }),
		/above about 20%/,
		"not below what was missed",
	);
	assert.doesNotMatch(adviceFor({ ...at, drifts: [] }, [trial(1, unclear), trial(2, unclear)]), /about/);
	assert.doesNotMatch(second, /once more/);
	assert.equal(
		adviceFor({ ...at, trials: 2 }, [trial(1, ""), trial(2, unclear)]),
		"Trial 1 tried this already: reverted.",
	);
});

it("says how far a value is from the baseline", () => {
	assert.equal(changePercent(-5, -10), 50);
	assert.equal(changePercent(2, 3), -33.33);
	assert.equal(changePercent(1, 0), undefined);
});

it("places trials on clean ticks, one value alone included", () => {
	assert.deepEqual(ticksFor(82, 118), [80, 90, 100, 110, 120]);
	assert.ok(ticksFor(5, 5).length > 1);
	assert.ok(ticksFor(0, 0).every(Number.isFinite));
	const trial = (n: number, outcome: Trial["outcome"], value: number | null) =>
		({ trial: n, outcome, value }) as Trial;
	const frame = { left: 0, right: 100, top: 0, bottom: 100 };
	const plot = plotOf([trial(0, "baseline", 100), trial(1, "failed", null), trial(2, "kept", 80)], frame);
	assert.equal(plot.points[1]?.y, undefined);
	assert.equal(plot.best, "M0 0H100V100H100");

	const wild = plotOf([trial(0, "baseline", 100), trial(1, "reverted", 2_519), trial(2, "kept", 80)], frame);
	assert.deepEqual([wild.points[1]?.beyond, wild.points[1]?.y], ["above", 0], "at the edge, not on the axis");
	assert.ok(wild.ticks.every(({ value }) => value <= 150));
});
