// When a task runs next: cron expressions, intervals and one-time schedules, with quiet hours, in an IANA time zone. No
// clock and no store: every function takes the time it asks from.
//
// Clock changes, as cron does them. A cron job with a fixed hour runs once a day whatever the clocks do: at a time the
// clocks skip it runs that much later, and at a time that comes twice it runs the first time. One whose hour is `*` (or
// `*/n`) follows the clock as it passes: nothing at times skipped, twice at times that come twice.

import type { QuietHours, Schedule } from "./contract.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How far ahead a cron expression is searched, in days: over eight years, the longest between two 29 Februaries. */
const DAYS_AHEAD = 3000;

/** Why a schedule is refused: a key of `messages.ts`. */
export type ScheduleProblem = "badCron" | "badTimeZone" | "badTime" | "badQuietHours" | "past" | "never";

/** A schedule refused, by the reason people read. */
export class ScheduleError extends Error {
	readonly problem: ScheduleProblem;
	constructor(problem: ScheduleProblem, detail: string) {
		super(detail);
		this.name = "ScheduleError";
		this.problem = problem;
	}
}

/** A schedule checked and read, ready to ask (`nextRun`). */
export type Plan = {
	readonly timing: Timing;
	readonly timezone: string;
	readonly quiet: Quiet | undefined;
};

/** What a schedule says, read: a cron expression's fields, an interval from `anchor`, or a time. */
type Timing =
	| { readonly kind: "cron"; readonly cron: Cron }
	| { readonly kind: "every"; readonly period: number; readonly anchor: number }
	| { readonly kind: "once"; readonly at: number };

/** Quiet hours in minutes of the day. */
type Quiet = { readonly from: number; readonly to: number; readonly mode: QuietHours["mode"] };

/** A cron expression's fields, each value in order. */
export type Cron = {
	readonly minutes: readonly number[];
	readonly hours: readonly number[];
	readonly days: ReadonlySet<number>;
	readonly months: ReadonlySet<number>;
	readonly weekdays: ReadonlySet<number>;
	/** Whether the hour follows the clock (any starting with `*`) rather than naming hours. */
	readonly everyHour: boolean;
	/** Whether a day matches by either day field (both named), else by both. */
	readonly eitherDay: boolean;
};

/**
 * `schedule` in `timezone` with `quiet` hours, checked and read; an interval counts from `anchor`. Throws a
 * `ScheduleError` for what can't be read.
 */
export function planOf(schedule: Schedule, timezone: string, quiet: QuietHours | null, anchor: number): Plan {
	checkTimeZone(timezone);
	return {
		timing: timingOf(schedule, timezone, anchor),
		timezone,
		quiet: quiet === null ? undefined : quietOf(quiet),
	};
}

/**
 * The next run of `plan` after `after`: a time inside its quiet hours is put off to their end or passed over; `null`: it
 * never runs again.
 */
export function nextRun(plan: Plan, after: number): number | null {
	const { quiet, timezone, timing } = plan;
	if (timing.kind === "once") return nextOnce(timing.at, quiet, timezone, after);
	let from = after;
	// Each pass leaves one stretch of quiet hours behind; more than the days searched never ends well.
	for (let passes = 0; passes < DAYS_AHEAD; passes++) {
		const next = nextTime(timing, timezone, from);
		if (next === null || quiet === undefined || !isQuiet(quiet, timezone, next)) return next;
		const end = quietEnd(quiet, timezone, next);
		if (quiet.mode === "defer") return end;
		// Nothing before the end runs: ask again from just before it.
		from = end - 1;
	}
	return null;
}

/** The one run at `at` as `quiet` hours leave it, if it is after `after`: put off, it is ahead until their end. */
function nextOnce(at: number, quiet: Quiet | undefined, timezone: string, after: number): number | null {
	const held = quiet !== undefined && isQuiet(quiet, timezone, at);
	if (held && quiet.mode === "skip") return null;
	const time = held ? quietEnd(quiet, timezone, at) : at;
	return time > after ? time : null;
}

/** Refuses what isn't a region's name (`EST` and `+02:00` never change their clocks) and one unknown here. */
function checkTimeZone(timezone: string): void {
	try {
		if (timezone !== "UTC" && !/^[a-z]+\//i.test(timezone)) throw new RangeError(timezone);
		formatOf(timezone);
	} catch {
		throw new ScheduleError("badTimeZone", `${timezone} is no IANA time zone (say Europe/Lisbon, or UTC)`);
	}
}

/** `schedule` read (see `Timing`). */
function timingOf(schedule: Schedule, timezone: string, anchor: number): Timing {
	switch (schedule.kind) {
		case "cron":
			return { kind: "cron", cron: parseCron(schedule.expression) };
		case "every":
			return { kind: "every", period: schedule.minutes * MINUTE, anchor };
		case "once":
			return { kind: "once", at: timeOf(schedule.at, timezone) };
	}
}

/** The first time of a repeating `timing` after `after`, quiet hours aside; `null`: none. */
function nextTime(timing: Exclude<Timing, { kind: "once" }>, timezone: string, after: number): number | null {
	if (timing.kind === "cron") return nextCron(timing.cron, timezone, after);
	const { anchor, period } = timing;
	return anchor + Math.max(1, Math.floor((after - anchor) / period) + 1) * period;
}

// Cron.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The names cron takes for whole expressions. */
const NICKNAMES: Readonly<Record<string, string>> = {
	"@yearly": "0 0 1 1 *",
	"@annually": "0 0 1 1 *",
	"@monthly": "0 0 1 * *",
	"@weekly": "0 0 * * 0",
	"@daily": "0 0 * * *",
	"@midnight": "0 0 * * *",
	"@hourly": "0 * * * *",
};

/** Cron expression `expression` read: minute, hour, day of month, month, day of week. */
export function parseCron(expression: string): Cron {
	const text = expression.trim().toLowerCase();
	const fields = (Object.hasOwn(NICKNAMES, text) ? NICKNAMES[text]! : text).split(/\s+/);
	const [minute, hour, day, month, weekday] = fields;
	if (
		fields.length !== 5 ||
		minute === undefined ||
		hour === undefined ||
		day === undefined ||
		month === undefined ||
		weekday === undefined
	) {
		throw new ScheduleError(
			"badCron",
			`"${expression}" is no cron expression: five fields (minute, hour, day of month, month, day of week)`,
		);
	}
	const read = (field: string, min: number, max: number, what: string, names: readonly string[] = []) =>
		fieldOf(field, { min, max, what, names, expression });
	return {
		minutes: read(minute, 0, 59, "minute"),
		hours: read(hour, 0, 23, "hour"),
		days: new Set(read(day, 1, 31, "day of month")),
		months: new Set(read(month, 1, 12, "month", MONTHS)),
		// 7 is Sunday too.
		weekdays: new Set(read(weekday, 0, 7, "day of week", WEEKDAYS).map((value) => value % 7)),
		everyHour: hour.startsWith("*"),
		eitherDay: !day.startsWith("*") && !weekday.startsWith("*"),
	};
}

/** What a field takes: its bounds, the names it knows (the first is `min`) and what to call it. */
type FieldRule = {
	readonly min: number;
	readonly max: number;
	readonly what: string;
	readonly names: readonly string[];
	readonly expression: string;
};

/** Field `field`'s values in order: a list of `*`, values and ranges, each with a step after `/`. */
function fieldOf(field: string, rule: FieldRule): readonly number[] {
	const refuse = (): never => {
		throw new ScheduleError(
			"badCron",
			`"${rule.expression}": "${field}" is no ${rule.what} (${rule.min} to ${rule.max})`,
		);
	};
	const numberOf = (text: string): number => {
		const named = rule.names.indexOf(text);
		const value = named >= 0 ? rule.min + named : /^\d{1,2}$/.test(text) ? Number(text) : Number.NaN;
		return value >= rule.min && value <= rule.max ? value : refuse();
	};
	const values = new Set<number>();
	for (const part of field.split(",")) {
		const [range = "", stepText, ...more] = part.split("/");
		if (more.length > 0) refuse();
		const step = stepText === undefined ? 1 : /^\d{1,2}$/.test(stepText) ? Number(stepText) : 0;
		// A `*` weekday ends on Saturday: 7 is Sunday again. A step past the whole field would only ever hit its start.
		const last = rule.max === 7 ? 6 : rule.max;
		if (step < 1 || step > last - rule.min + 1) refuse();
		const [fromText = "", toText, ...rest] = range.split("-");
		if (rest.length > 0) refuse();
		const all = range === "*";
		const from = all ? rule.min : numberOf(fromText);
		// `5/10` is from 5 on, as cron reads it.
		const to = all ? last : toText !== undefined ? numberOf(toText) : stepText === undefined ? from : last;
		if (to < from) refuse();
		for (let value = from; value <= to; value += step) values.add(value);
	}
	return [...values].sort((a, b) => a - b);
}

/** The first time after `after` that `cron` matches in `timezone`; `null`: none within `DAYS_AHEAD` days. */
function nextCron(cron: Cron, timezone: string, after: number): number | null {
	const today = Math.floor(wallAt(after, timezone) / DAY);
	// From the day before: a time put off by the clocks can land on the next day.
	for (let day = today - 1; day < today + DAYS_AHEAD; day++) {
		if (!dayMatches(cron, day)) continue;
		const found = firstOnDay(cron, day * DAY, timezone, after);
		if (found !== undefined) return found;
	}
	return null;
}

/** Whether `cron` runs on day `day` (days since 1970-01-01, as a calendar reads them). */
function dayMatches(cron: Cron, day: number): boolean {
	const date = new Date(day * DAY);
	if (!cron.months.has(date.getUTCMonth() + 1)) return false;
	const byDay = cron.days.has(date.getUTCDate());
	const byWeekday = cron.weekdays.has(date.getUTCDay());
	return cron.eitherDay ? byDay || byWeekday : byDay && byWeekday;
}

/** The first time after `after` that `cron` matches on the day starting at wall time `day`; `undefined`: none. */
function firstOnDay(cron: Cron, day: number, timezone: string, after: number): number | undefined {
	const change = changeAround(day, timezone);
	let first: number | undefined;
	for (const hour of cron.hours) {
		for (const minute of cron.minutes) {
			const wall = day + hour * HOUR + minute * MINUTE;
			for (const time of timesOf(wall, change, cron.everyHour)) {
				if (time > after && (first === undefined || time < first)) first = time;
			}
			// Without a clock change the day's times come in order.
			if (first !== undefined && change.at === undefined) return first;
		}
	}
	return first;
}

// Wall time: a time zone's clock read as if it were UTC, in milliseconds.

const FORMATS = new Map<string, Intl.DateTimeFormat>();

/** The format reading `timezone`'s clock, kept. Throws for a zone unknown here. */
function formatOf(timezone: string): Intl.DateTimeFormat {
	const kept = FORMATS.get(timezone);
	if (kept !== undefined) return kept;
	const format = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		calendar: "gregory",
		numberingSystem: "latn",
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	});
	FORMATS.set(timezone, format);
	return format;
}

/** `timezone`'s clock at `time`. */
function wallAt(time: number, timezone: string): number {
	const parts: Record<string, number> = {};
	for (const { type, value } of formatOf(timezone).formatToParts(time)) parts[type] = Number(value);
	return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

/** `timezone`'s clock at `time`, to the minute, as a date field takes it: `2026-12-24T09:00`. */
export function clockAt(time: number, timezone: string): string {
	return new Date(wallAt(time, timezone)).toISOString().slice(0, 16);
}

/** How far `timezone`'s clock is ahead of UTC at `time`, to the second. */
function offsetAt(time: number, timezone: string): number {
	const second = Math.floor(time / 1000) * 1000;
	return wallAt(second, timezone) - second;
}

/** The clock around a day: its offset, and its change if it has one (when, and the offset from then on). */
type Change = { readonly before: number; readonly after: number; readonly at: number | undefined };

/** `timezone`'s clock around the day starting at wall time `day` (a zone changes at most once in so short a time). */
function changeAround(day: number, timezone: string): Change {
	// Every offset lies within 14 hours of UTC: the day, whichever zone reads it.
	let low = day - 14 * HOUR;
	let high = day + DAY + 14 * HOUR;
	const before = offsetAt(low, timezone);
	const after = offsetAt(high, timezone);
	if (before === after) return { before, after, at: undefined };
	while (high - low > 1000) {
		const middle = Math.floor((low + high) / 2000) * 1000;
		if (offsetAt(middle, timezone) === before) low = middle;
		else high = middle;
	}
	return { before, after, at: high };
}

/**
 * When the clock shows `wall`, in order. `asItPasses`: every time it does (none for a time skipped, two for one that
 * comes twice); else once: the first of two, and a time skipped as much later as the clock moved.
 */
function timesOf(wall: number, { before, after, at }: Change, asItPasses: boolean): readonly number[] {
	if (at === undefined) return [wall - before];
	const early = wall - before < at ? [wall - before] : [];
	const late = wall - after >= at ? [wall - after] : [];
	const shown = [...early, ...late];
	if (asItPasses) return shown;
	return [shown[0] ?? wall - before];
}

/** The one time `timezone`'s clock shows `wall` (see `timesOf`). */
function timeAtWall(wall: number, timezone: string): number {
	return timesOf(wall, changeAround(Math.floor(wall / DAY) * DAY, timezone), false)[0]!;
}

// One time.

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/i;

const AHEAD = /^\+(\d{1,6})([mhd])$/i;
const UNIT = { m: MINUTE, h: HOUR, d: DAY };

/** `schedule` with a time said as so long from `now` (`+45m`, `+2h`, `+3d`) as the time it comes to. */
export function settledAt(schedule: Schedule, now: number): Schedule {
	const found = schedule.kind === "once" ? AHEAD.exec(schedule.at.trim()) : null;
	if (found === null) return schedule;
	const time = new Date(now + Number(found[1]) * UNIT[found[2]!.toLowerCase() as keyof typeof UNIT]);
	if (Number.isNaN(time.getTime()) || time.getUTCFullYear() > 9999) throw badTime(found[0]);
	return { kind: "once", at: time.toISOString().replace(/\.\d+Z$/, "Z") };
}

/** The time `text` (ISO 8601) says: by its own offset, else on `timezone`'s clock. */
function timeOf(text: string, timezone: string): number {
	const found = LOCAL.exec(text.trim());
	if (found === null) throw badTime(text);
	const [year, month, day, hour, minute, second] = found.slice(1, 7).map((part) => Number(part ?? 0)) as [
		number,
		number,
		number,
		number,
		number,
		number,
	];
	const wall = Date.UTC(year, month - 1, day, hour, minute, second);
	// A date no calendar has (30 February) rolls over: it reads back as another.
	const date = new Date(wall);
	const same = date.getUTCMonth() === month - 1 && date.getUTCDate() === day && date.getUTCHours() === hour;
	if (!same || minute > 59 || second > 59) throw badTime(text);
	const offset = found[7];
	if (offset === undefined) return timeAtWall(wall, timezone);
	if (offset.toUpperCase() === "Z") return wall;
	const digits = offset.replace(":", "");
	const ahead = Number(digits.slice(1, 3)) * HOUR + Number(digits.slice(3, 5)) * MINUTE;
	return digits.startsWith("-") ? wall + ahead : wall - ahead;
}

/** The refusal of a time that can't be read. */
function badTime(text: string): ScheduleError {
	return new ScheduleError("badTime", `"${text}" is no date and time (say 2027-01-31T09:00, or +45m, +2h, +3d)`);
}

// Quiet hours.

/** `quiet` in minutes of the day. */
function quietOf({ from, to, mode }: QuietHours): Quiet {
	const read = { from: minuteOf(from), to: minuteOf(to), mode };
	if (read.from === read.to) throw new ScheduleError("badQuietHours", "quiet hours start and end at different times");
	return read;
}

/** `HH:MM` as a minute of the day. */
function minuteOf(text: string): number {
	const found = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
	if (found === null) throw new ScheduleError("badQuietHours", `"${text}" is no time of day (say 22:00)`);
	return Number(found[1]) * 60 + Number(found[2]);
}

/** Whether `time` is in `quiet` hours: from their start up to, not including, their end. */
function isQuiet({ from, to }: Quiet, timezone: string, time: number): boolean {
	const wall = wallAt(time, timezone);
	const minute = Math.floor((wall - Math.floor(wall / DAY) * DAY) / MINUTE);
	return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/** When the `quiet` hours `time` is in end. */
function quietEnd({ to }: Quiet, timezone: string, time: number): number {
	const wall = wallAt(time, timezone);
	const day = Math.floor(wall / DAY) * DAY;
	const end = timeAtWall(day + to * MINUTE, timezone);
	// Over midnight, or the clocks went back meanwhile: the next day's.
	return end > time ? end : timeAtWall(day + DAY + to * MINUTE, timezone);
}
