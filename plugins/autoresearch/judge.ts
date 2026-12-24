// The keep rule, shared by the worker that measures a trial and the server that records it.

import type { Experiment, Guard, MetricValue } from "./contract.ts";

/** How the reason of a trial starts whose gain may be real, but is too small to tell from the noise. */
export const WITHIN_NOISE = "The gain is within the noise";
/** Confirmed: how many times the drift between measurements of the same code a gain must be. */
const CLEARLY = 2;
/** What makes the median of distances comparable to one large drift (a standard deviation, where noise is normal). */
const TYPICAL = 1.48;
/** A gain as large as the usual bar misses it about every other time; one this many times as large mostly passes. */
const LIKELY = 1.5;

export function median(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	const upper = sorted[middle] ?? Number.NaN;
	return sorted.length % 2 === 1 ? upper : rounded(((sorted[middle - 1] ?? upper) + upper) / 2);
}

/** How far `values` typically lie from their median (the median of the distances): one odd run doesn't move it. */
export function spreadOf(values: readonly number[]): number {
	const middle = median(values);
	return median(values.map((value) => rounded(Math.abs(value - middle))));
}

/** `value` without the last digits that floating point sums add. */
export function rounded(value: number): number {
	return Number(value.toPrecision(12));
}

const short = (value: number) => Number(value.toPrecision(4));

/** A trial's runs of the primary metric: once, or twice with the best measured `again` in between. */
export type Runs = { readonly rounds: readonly (readonly number[])[]; readonly again: readonly number[] };
export type Measured = Runs & { readonly secondary: readonly MetricValue[]; readonly simpler: boolean };
type Against = Pick<Experiment, "bestRuns" | "bestSpread" | "drifts" | "metric" | "minImprovement" | "guards">;

const gainOver = (best: number, value: number, { metric }: Pick<Experiment, "metric">) =>
	rounded(metric.direction === "lower" ? best - value : value - best);

/** The trial's value: the median of all its runs. */
export function primaryOf({ rounds }: Pick<Runs, "rounds">): number | null {
	return rounds.length === 0 ? null : median(rounds.flat());
}

/** The trial's own noise: how far apart its two measurements came out, or its runs where it was measured once. */
export function noiseOf({ rounds }: Pick<Runs, "rounds">): number {
	const [first, second] = rounds;
	if (first === undefined) return 0;
	return second === undefined ? spreadOf(first) : rounded(Math.abs(median(first) - median(second)));
}

/**
 * How far apart measurements of the same code came out in a trial that was measured twice, the trial's own and the
 * best's, each in parts of its value: what a later trial's gain is held against too.
 */
export function driftsOf({ rounds, again }: Runs, bestRuns: readonly number[]): number[] {
	const pairs = [rounds.map(median), [median(bestRuns), median(again)]];
	if (rounds.length < 2 || again.length === 0) return [];
	return pairs.flatMap(([one = 0, other = 0]) => (one === 0 ? [] : [rounded(Math.abs(one - other) / Math.abs(one))]));
}

/**
 * The noise that a confirmed trial's gain must clearly beat: its largest drift, or what is typical for the experiment.
 * Two drifts alone agree by chance now and then, and would let a change through that does nothing.
 */
function driftNoise(measured: Runs, { bestRuns, drifts }: Against): number {
	const old = Math.abs(median(bestRuns) - median(measured.again));
	const typical = drifts.length === 0 ? 0 : TYPICAL * median(drifts) * Math.abs(median(bestRuns));
	return rounded(Math.max(noiseOf(measured), old, typical));
}

/** What a trial's gain is held against: the best with its new runs, the noise, and how far a gain must get beyond it. */
function heldAgainst(measured: Runs, experiment: Against) {
	const best = median([...experiment.bestRuns, ...measured.again]);
	const confirmed = measured.rounds.length > 1 && measured.again.length > 0;
	const noise = confirmed ? driftNoise(measured, experiment) : Math.max(noiseOf(measured), experiment.bestSpread);
	return { best, confirmed, noise, bar: (confirmed ? CLEARLY : 1) * noise };
}

/** How large a gain, in percent of the best, had to be to stand out from the noise in this trial. */
export function barOf(measured: Runs, experiment: Against): number {
	const { best, bar } = heldAgainst(measured, experiment);
	return best === 0 ? 0 : rounded((100 * bar) / Math.abs(best));
}

/**
 * How large a gain, in percent, is likely to be kept, never less than the `bar` that the last trial missed. Undefined
 * where nothing drifted.
 */
export function likelyKept({ drifts }: Pick<Experiment, "drifts">, bar: number): number | undefined {
	const usual = drifts.length === 0 ? 0 : 100 * CLEARLY * TYPICAL * median(drifts);
	const gain = Math.max(LIKELY * usual, bar);
	if (gain === 0) return undefined;
	return gain < 10 ? Math.ceil(gain * 10) / 10 : Math.ceil(gain);
}

/**
 * Whether a first measurement within every guard is worth a second one of both the trial and the best: it looks like a
 * gain, or is so close that the noise may hide one, or only has to be as good.
 */
export function worthConfirming(
	{ runs, secondary }: { readonly runs: readonly number[]; readonly secondary: readonly MetricValue[] },
	simpler: boolean,
	experiment: Against,
): boolean {
	if (brokenGuard(experiment.guards, secondary) !== undefined) return false;
	const gain = gainOver(median(experiment.bestRuns), median(runs), experiment);
	return simpler || gain > 0 || gain > -CLEARLY * experiment.bestSpread;
}

/**
 * Whether a trial is kept, whether that is for a gain, and why where its value doesn't say it: it must beat the best
 * by the minimum and clearly by more than the noise, within every guard. A simpler change only has to be as good as the best within the noise.
 */
export function judge(
	measured: Measured,
	experiment: Against,
): { readonly keep: boolean; readonly better: boolean; readonly why: string } {
	const value = primaryOf(measured);
	if (value === null) return { keep: false, better: false, why: "" };
	const { best, confirmed, noise, bar } = heldAgainst(measured, experiment);
	const gain = gainOver(best, value, experiment);
	const enough = gain > 0 && gain >= (Math.abs(best) * experiment.minImprovement) / 100;
	const better = enough && gain > bar;
	const compared = confirmed ? ` The best until then, measured again beside it: ${short(best)}.` : "";
	if (!better && !(measured.simpler && gain >= -noise)) {
		if (enough) return { keep: false, better: false, why: `${WITHIN_NOISE} (±${short(noise)}).${compared}` };
		return { keep: false, better: false, why: compared.trim() };
	}
	const broken = brokenGuard(experiment.guards, measured.secondary);
	if (broken !== undefined) return { keep: false, better: false, why: broken };
	return {
		keep: true,
		better,
		why: better ? compared.trim() : `Kept because it is simpler and as good as the best.${compared}`,
	};
}

/** The first guard that `secondary` breaks, in words. */
function brokenGuard(guards: readonly Guard[], secondary: readonly MetricValue[]): string | undefined {
	for (const { name, direction, limit } of guards) {
		const value = secondary.find((metric) => metric.name === name)?.value;
		if (value === undefined) return `The benchmark printed no ${name}, which is guarded.`;
		if (direction === "lower" ? value > limit : value < limit) {
			return `${name} is ${rounded(value)}, but must be ${direction === "lower" ? "at most" : "at least"} ${rounded(limit)}.`;
		}
	}
	return undefined;
}
