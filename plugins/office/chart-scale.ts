// The numbers behind a drawn chart: the steps of its axis, and where its marks start and end.

import type { Chart } from "./model.ts";

/** Steps a person reads (1, 2, 5 and their tens) from below `low` to above `high`. */
export function ticksFrom(low: number, high: number, fixedLow?: number, fixedHigh?: number): number[] {
	const [from, to] = [fixedLow ?? low, fixedHigh ?? high];
	const span = to > from ? to - from : Math.abs(to) || 1;
	const rough = span / 5;
	const power = 10 ** Math.floor(Math.log10(rough));
	const step = ([1, 2, 2.5, 5, 10].find((size) => size * power >= rough) ?? 10) * power;
	const first = fixedLow ?? Math.floor(from / step + 1e-9) * step;
	const last = fixedHigh ?? (to > from ? Math.ceil(to / step - 1e-9) * step : first + 5 * step);
	const ticks: number[] = [];
	for (let at = 0; first + at * step <= last + step * 1e-6 && at < 50; at++)
		ticks.push(Number((first + at * step).toPrecision(12)));
	return ticks;
}

/** The smallest and the largest of `values` and 0: in a loop, as a file's values may be too many for one call. */
export function reachOf(values: Iterable<number | undefined>): [low: number, high: number] {
	let [low, high] = [0, 0];
	for (const value of values) {
		if (value === undefined) continue;
		low = Math.min(low, value);
		high = Math.max(high, value);
	}
	return [low, high];
}

/** A series' marks with where each starts: on what is stacked below it, or on nothing. */
export function stackedValues({ series, stacked }: Chart): { from: number; to: number }[][] {
	const [up, down]: [number[], number[]] = [[], []];
	const totals = (series[0]?.values ?? []).map((_, at) =>
		series.reduce((sum, { values }) => sum + Math.abs(values[at] ?? 0), 0),
	);
	return series.map(({ values }) =>
		values.map((value, at) => {
			if (stacked === undefined) return { from: 0, to: value ?? 0 };
			const amount = stacked === "share" ? (value ?? 0) / (totals[at] || 1) : (value ?? 0);
			const pile = amount < 0 ? down : up;
			const from = pile[at] ?? 0;
			pile[at] = from + amount;
			return { from, to: from + amount };
		}),
	);
}
