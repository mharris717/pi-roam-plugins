// The trial chart's geometry, apart from its drawing: scales, clean ticks, the best-so-far line, and what is off scale.

import type { Trial } from "./contract.ts";

/** Round tick values covering `low` to `high`, about `count` of them. */
export function ticksFor(low: number, high: number, count = 4): number[] {
	const span = high - low || Math.abs(high) || 1;
	const from = high === low ? low - span / 2 : low;
	const to = high === low ? high + span / 2 : high;
	const raw = (to - from) / count;
	const magnitude = 10 ** Math.floor(Math.log10(raw));
	const step = ([1, 2, 5, 10].find((multiple) => multiple * magnitude >= raw) ?? 10) * magnitude;
	const first = Math.floor(from / step);
	const last = Math.ceil(to / step);
	return Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toPrecision(12)));
}

export type Point = {
	readonly trial: Trial;
	readonly x: number;
	readonly y: number | undefined;
	/** Its value lies past the axis on this side; it is drawn at the edge. */
	readonly beyond?: "above" | "below";
};

export type Plot = {
	readonly points: readonly Point[];
	readonly ticks: readonly { readonly value: number; readonly y: number }[];
	/** The best value so far as a step line, as an SVG path. */
	readonly best: string;
	/** Trial numbers to label along the bottom. */
	readonly labels: readonly number[];
};

export type Frame = {
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
};

/**
 * What the axis shows: the baseline and every kept trial, with as much again on both sides (at least a quarter of the
 * baseline). One wildly slow trial would press all the others flat otherwise.
 */
function shownRange(trials: readonly Trial[]): { readonly low: number; readonly high: number } {
	const landmarks = trials.flatMap(({ outcome, value }) =>
		value !== null && (outcome === "baseline" || outcome === "kept") ? [value] : [],
	);
	const [low, high] = [Math.min(...landmarks), Math.max(...landmarks)];
	const margin = Math.max(high - low, Math.abs(landmarks[0] ?? 0) / 4) || Number.POSITIVE_INFINITY;
	return { low: low - margin, high: high + margin };
}

/** Places `trials` (the baseline first) in `frame`. */
export function plotOf(trials: readonly Trial[], { left, right, top, bottom }: Frame): Plot {
	const range = shownRange(trials);
	const values = trials.flatMap(({ value }) =>
		value === null || value < range.low || value > range.high ? [] : [value],
	);
	const ticks = ticksFor(Math.min(...values), Math.max(...values));
	const low = ticks[0] ?? 0;
	const high = ticks.at(-1) ?? 1;
	const y = (value: number) => bottom - ((Math.min(high, Math.max(low, value)) - low) / (high - low)) * (bottom - top);
	const beyond = (value: number) =>
		value > high ? ({ beyond: "above" } as const) : value < low ? ({ beyond: "below" } as const) : {};
	const lastTrial = Math.max(1, trials.length - 1);
	const x = (index: number) => left + (index / lastTrial) * (right - left);
	const points = trials.map((trial, index) => ({
		trial,
		x: x(index),
		y: trial.value === null ? undefined : y(trial.value),
		...(trial.value === null ? {} : beyond(trial.value)),
	}));
	let best = "";
	for (const { trial, x: at, y: height } of points) {
		if (trial.outcome === "baseline") best = `M${at} ${height}`;
		else if (trial.outcome === "kept") best += `H${at}V${height}`;
	}
	if (points.length > 1) best += `H${right}`;
	const every = Math.max(1, Math.ceil(lastTrial / Math.max(1, Math.floor((right - left) / 48))));
	const labels = trials.map((_, index) => index).filter((index) => index % every === 0);
	return { points, ticks: ticks.map((value) => ({ value, y: y(value) })), best, labels };
}
