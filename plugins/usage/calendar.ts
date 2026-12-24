// Calendar days in the server's time zone, as `YYYY-MM-DD` text that sorts by date.

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

export function dayOf(ms: number): string {
	const date = new Date(ms);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Moves `day` by whole days. Counts in UTC, so a daylight saving change neither skips nor repeats one. */
export function addDays(day: string, count: number): string {
	return new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
}

/** Every day from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
	const days: string[] = [];
	for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
	return days;
}

export function monthOf(day: string): string {
	return day.slice(0, 7);
}

/** Every month (`YYYY-MM`) from `from`'s to `to`'s, both included. */
export function monthsBetween(from: string, to: string): string[] {
	const months: string[] = [];
	for (let day = `${monthOf(from)}-01`; day <= to; day = addDays(day, 32).replace(/\d\d$/, "01")) {
		months.push(monthOf(day));
	}
	return months;
}

export function daysInMonth(day: string): number {
	return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
}

/** The local day a UUIDv7 was made, from its millisecond timestamp. */
export function dayOfId(id: string): string {
	return dayOf(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16));
}
