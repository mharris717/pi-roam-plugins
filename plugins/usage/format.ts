// Number and date formatting for the Usage app, in the reader's locale.

import { formatTime } from "@earendil-works/pi-roam/v1";

const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" });
const smallMoney = new Intl.NumberFormat(undefined, {
	style: "currency",
	currency: "USD",
	minimumFractionDigits: 2,
	maximumFractionDigits: 4,
});
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const dayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const fullDayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const DAY = { month: "short", day: "numeric" } as const;
const CLOCK = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
const monthFormat = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });

/** USD: cents, or up to a hundredth of a cent below a dollar. */
export function formatCost(usd: number): string {
	if (usd > 0 && usd < 0.0001) return `<${smallMoney.format(0.0001)}`;
	return usd < 1 ? smallMoney.format(usd) : money.format(usd);
}

export function formatTokens(count: number): string {
	return count < 10_000 ? whole.format(count) : compact.format(count);
}

export function formatPercent(share: number | undefined): string {
	return share === undefined ? "–" : percent.format(share);
}

/** A `YYYY-MM-DD` day or `YYYY-MM` month. */
export function formatStart(start: string, long = false): string {
	if (start.length === 7) return monthFormat.format(Date.parse(`${start}-01T00:00:00Z`));
	return (long ? fullDayFormat : dayFormat).format(Date.parse(`${start}T00:00:00Z`));
}

/** A point in time, in the reader's own time zone. */
export function formatMoment(ms: number): string {
	return `${formatTime(ms, DAY)}, ${formatTime(ms, CLOCK)}`;
}

/** A length of time in its largest whole unit. */
export function formatGap(ms: number): string {
	const minutes = Math.floor(ms / 60_000);
	const [value, unit] =
		minutes < 1
			? [Math.floor(ms / 1_000), "second"]
			: minutes < 60
				? [minutes, "minute"]
				: minutes < 24 * 60
					? [Math.floor(minutes / 60), "hour"]
					: [Math.floor(minutes / (24 * 60)), "day"];
	return new Intl.NumberFormat(undefined, { style: "unit", unit, unitDisplay: "long" }).format(value);
}

/** A round axis maximum (1, 2, 2.5 or 5 times a power of ten) at or above `value`. */
export function axisMax(value: number): number {
	if (!(value > 0)) return 1;
	const power = 10 ** Math.floor(Math.log10(value));
	const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= value * (1 - 1e-9)) ?? 10;
	return step * power;
}
