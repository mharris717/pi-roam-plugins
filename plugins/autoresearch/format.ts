// How the page writes an experiment's numbers and outcomes.

import { changePercent, type Outcome } from "./contract.ts";

const NUMBER = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });
const WHOLE = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const PERCENT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, signDisplay: "exceptZero" });

/** `value` with its unit, to four significant digits, whole from 1,000 on. */
export function formatValue(value: number, unit: string): string {
	const text = (Math.abs(value) >= 1_000 ? WHOLE : NUMBER).format(value);
	return unit === "" ? text : `${text} ${unit}`;
}

/** How far `value` is from `baseline`, such as `-12.5%`; a dash from a baseline of 0. */
export function formatChange(value: number, baseline: number): string {
	const change = changePercent(value, baseline);
	return change === undefined ? "–" : `${PERCENT.format(change)}%`;
}

/** Each outcome's message. */
export const OUTCOME_LABEL = {
	baseline: "outcomeBaseline",
	kept: "outcomeKept",
	reverted: "outcomeReverted",
	failed: "outcomeFailed",
	"checks-failed": "outcomeChecksFailed",
} as const satisfies Record<Outcome, string>;
