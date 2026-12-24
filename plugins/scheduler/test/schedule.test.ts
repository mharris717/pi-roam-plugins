// The schedule alone: cron fields, day rules, clock changes, intervals, one-time schedules and quiet hours.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { QuietHours, Schedule } from "../contract.ts";
import { nextRun, parseCron, planOf, type ScheduleError, settledAt } from "../schedule.ts";

const at = (iso: string) => Date.parse(iso);
const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString().replace(".000Z", "Z"));
const cron = (expression: string): Schedule => ({ kind: "cron", expression });

/** The next `count` runs of `schedule` after `after`. */
function runs(
	schedule: Schedule,
	timezone: string,
	after: string,
	count: number,
	quiet: QuietHours | null = null,
): (string | null)[] {
	const plan = planOf(schedule, timezone, quiet, at(after));
	const found: (string | null)[] = [];
	let from = at(after);
	for (let index = 0; index < count; index++) {
		const next = nextRun(plan, from);
		found.push(iso(next));
		if (next === null) break;
		from = next;
	}
	return found;
}

/** Why `read` is refused. */
function problem(read: () => unknown): string {
	try {
		read();
	} catch (error) {
		return (error as ScheduleError).problem;
	}
	return "accepted";
}

describe("cron", () => {
	it("reads values, lists, ranges, steps, names and nicknames", () => {
		assert.deepEqual(parseCron("*/20 9-17/4 1,15 JAN-mar mon-Fri").minutes, [0, 20, 40]);
		assert.deepEqual(parseCron("5/25 9-17/4 * * *").hours, [9, 13, 17]);
		assert.deepEqual(parseCron("5/25 * * * *").minutes, [5, 30, 55]);
		assert.deepEqual([...parseCron("0 0 * jan-mar *").months], [1, 2, 3]);
		assert.deepEqual([...parseCron("0 0 * * fri-7").weekdays], [5, 6, 0]);
		assert.deepEqual(parseCron("@Daily").hours, [0]);
	});

	it("refuses what isn't an expression", () => {
		for (const text of [
			"* * * *",
			"* * * * * *",
			"60 * * * *",
			"* 24 * * *",
			"* * 0 * *",
			"* * * 13 *",
			"* * * * 8",
			"*/0 * * * *",
			"*/61 * * * *",
			"0 */25 * * *",
			"9-5 * * * *",
			"1-2-3 * * * *",
			"1/2/3 * * * *",
			"a * * * *",
			"1, * * * *",
			"-1 * * * *",
			"@reboot",
			"",
		]) {
			assert.equal(
				problem(() => parseCron(text)),
				"badCron",
				text,
			);
		}
	});

	it("runs in the task's time zone", () => {
		assert.deepEqual(runs(cron("30 9 * * mon-fri"), "Europe/Lisbon", "2027-07-02T12:00:00Z", 2), [
			"2027-07-05T08:30:00Z",
			"2027-07-06T08:30:00Z",
		]);
		assert.deepEqual(runs(cron("0 0 * * *"), "Asia/Kolkata", "2027-01-01T00:00:00Z", 1), ["2027-01-01T18:30:00Z"]);
		assert.deepEqual(runs(cron("0 0 * * *"), "Pacific/Kiritimati", "2027-01-01T10:00:00Z", 1), [
			"2027-01-02T10:00:00Z",
		]);
	});

	it("never answers the time it was asked from, seconds or not", () => {
		assert.deepEqual(runs(cron("* * * * *"), "UTC", "2027-01-01T00:00:00Z", 1), ["2027-01-01T00:01:00Z"]);
		assert.deepEqual(runs(cron("* * * * *"), "UTC", "2027-01-01T00:00:59Z", 1), ["2027-01-01T00:01:00Z"]);
	});

	it("matches either day field when both are named, both when one is *", () => {
		assert.deepEqual(runs(cron("0 0 13 * fri"), "UTC", "2027-01-08T12:00:00Z", 3), [
			"2027-01-13T00:00:00Z",
			"2027-01-15T00:00:00Z",
			"2027-01-22T00:00:00Z",
		]);
		assert.deepEqual(runs(cron("0 0 * * fri"), "UTC", "2027-01-08T12:00:00Z", 1), ["2027-01-15T00:00:00Z"]);
	});

	it("finds 29 February, also over 2100, and never 30 February", () => {
		assert.deepEqual(runs(cron("0 0 29 2 *"), "UTC", "2027-01-01T00:00:00Z", 1), ["2028-02-29T00:00:00Z"]);
		assert.deepEqual(runs(cron("0 0 29 2 *"), "UTC", "2096-03-01T00:00:00Z", 1), ["2104-02-29T00:00:00Z"]);
		assert.deepEqual(runs(cron("0 0 30 2 *"), "UTC", "2027-01-01T00:00:00Z", 1), [null]);
	});
});

describe("clock changes (New York, 2027: forward 14 March at 02:00, back 7 November at 02:00)", () => {
	const NY = "America/New_York";

	it("runs a daily job once: later by the hour skipped, the first of a time that comes twice", () => {
		assert.deepEqual(runs(cron("30 2 * * *"), NY, "2027-03-13T12:00:00Z", 2), [
			"2027-03-14T07:30:00Z",
			"2027-03-15T06:30:00Z",
		]);
		assert.deepEqual(runs(cron("30 1 * * *"), NY, "2027-11-06T12:00:00Z", 2), [
			"2027-11-07T05:30:00Z",
			"2027-11-08T06:30:00Z",
		]);
	});

	it("runs an hourly job every hour that passes", () => {
		assert.deepEqual(runs(cron("30 * * * *"), NY, "2027-03-14T06:00:00Z", 3), [
			"2027-03-14T06:30:00Z",
			"2027-03-14T07:30:00Z",
			"2027-03-14T08:30:00Z",
		]);
		assert.deepEqual(runs(cron("30 * * * *"), NY, "2027-11-07T05:00:00Z", 3), [
			"2027-11-07T05:30:00Z",
			"2027-11-07T06:30:00Z",
			"2027-11-07T07:30:00Z",
		]);
	});

	it("follows a change of half an hour (Lord Howe)", () => {
		assert.deepEqual(runs(cron("15 2 * * *"), "Australia/Lord_Howe", "2027-10-02T00:00:00Z", 2), [
			"2027-10-02T15:45:00Z",
			"2027-10-03T15:15:00Z",
		]);
	});
});

describe("intervals", () => {
	it("counts from its anchor, whatever was missed", () => {
		const plan = planOf({ kind: "every", minutes: 45 }, "UTC", null, at("2027-01-01T00:10:00Z"));
		assert.equal(iso(nextRun(plan, at("2027-01-01T00:10:00Z"))), "2027-01-01T00:55:00Z");
		assert.equal(iso(nextRun(plan, at("2027-01-01T00:55:00Z"))), "2027-01-01T01:40:00Z");
		assert.equal(iso(nextRun(plan, at("2027-01-01T06:00:00Z"))), "2027-01-01T06:10:00Z");
	});
});

describe("once", () => {
	const once = (text: string, timezone = "Europe/Lisbon", after = "2027-01-01T00:00:00Z") =>
		runs({ kind: "once", at: text }, timezone, after, 2);

	it("reads a time on the task's clock, or by its own offset", () => {
		assert.deepEqual(once("2027-07-01T09:00"), ["2027-07-01T08:00:00Z", null]);
		assert.deepEqual(once("2027-07-01 09:00:30"), ["2027-07-01T08:00:30Z", null]);
		assert.deepEqual(once("2027-07-01T09:00Z"), ["2027-07-01T09:00:00Z", null]);
		assert.deepEqual(once("2027-07-01T09:00:00.000+05:30"), ["2027-07-01T03:30:00Z", null]);
		assert.deepEqual(once("2027-07-01T09:00-0300"), ["2027-07-01T12:00:00Z", null]);
	});

	it("refuses what is no time", () => {
		for (const text of ["tomorrow", "2027-02-30T09:00", "2027-07-01", "2027-07-01T24:30", "2027-07-01T09:60"]) {
			assert.equal(
				problem(() => once(text)),
				"badTime",
				text,
			);
		}
	});
});

describe("quiet hours", () => {
	const night = (mode: QuietHours["mode"]): QuietHours => ({ from: "22:00", to: "07:00", mode });

	it("puts off to their end, once however many came due", () => {
		assert.deepEqual(runs(cron("0 */3 * * *"), "UTC", "2027-01-01T20:00:00Z", 4, night("defer")), [
			"2027-01-01T21:00:00Z",
			"2027-01-02T07:00:00Z",
			"2027-01-02T09:00:00Z",
			"2027-01-02T12:00:00Z",
		]);
	});

	it("passes over", () => {
		assert.deepEqual(runs(cron("0 */3 * * *"), "UTC", "2027-01-01T20:00:00Z", 3, night("skip")), [
			"2027-01-01T21:00:00Z",
			"2027-01-02T09:00:00Z",
			"2027-01-02T12:00:00Z",
		]);
	});

	it("starts at `from` and ends before `to`, within a day too, on the task's clock", () => {
		const lunch: QuietHours = { from: "12:00", to: "13:00", mode: "skip" };
		assert.deepEqual(runs(cron("0 11-13 * * *"), "Europe/Lisbon", "2027-07-01T00:00:00Z", 3, lunch), [
			"2027-07-01T10:00:00Z",
			"2027-07-01T12:00:00Z",
			"2027-07-02T10:00:00Z",
		]);
	});

	it("never runs a job wholly inside skipped hours", () => {
		assert.deepEqual(runs(cron("0 23 * * *"), "UTC", "2027-01-01T00:00:00Z", 1, night("skip")), [null]);
	});

	it("puts a one-time run off, still ahead until their end, or never runs it", () => {
		const late: Schedule = { kind: "once", at: "2027-01-01T23:00" };
		assert.deepEqual(runs(late, "UTC", "2027-01-01T00:00:00Z", 2, night("defer")), ["2027-01-02T07:00:00Z", null]);
		assert.deepEqual(runs(late, "UTC", "2027-01-02T03:00:00Z", 1, night("defer")), ["2027-01-02T07:00:00Z"]);
		assert.deepEqual(runs(late, "UTC", "2027-01-01T00:00:00Z", 1, night("skip")), [null]);
	});

	it("ends when the clock says so on a day it changes", () => {
		assert.deepEqual(runs(cron("0 23 * * *"), "America/New_York", "2027-03-13T12:00:00Z", 1, night("defer")), [
			"2027-03-14T11:00:00Z",
		]);
	});

	it("refuses hours it can't read", () => {
		const read = (from: string, to: string) =>
			problem(() => planOf(cron("0 0 * * *"), "UTC", { from, to, mode: "skip" }, 0));
		assert.equal(read("22:00", "22:00"), "badQuietHours");
		assert.equal(read("24:00", "07:00"), "badQuietHours");
		assert.equal(read("9:00a", "07:00"), "badQuietHours");
	});
});

it("refuses a time zone it doesn't know", () => {
	const read = (zone: string) => problem(() => planOf(cron("0 0 * * *"), zone, null, 0));
	for (const zone of ["Mars/Olympus", "EST", "+02:00", "utc", ""]) assert.equal(read(zone), "badTimeZone", zone);
	for (const zone of ["UTC", "Asia/Kolkata", "America/Argentina/Buenos_Aires"])
		assert.ok(planOf(cron("0 0 * * *"), zone, null, 0), zone);
});

it("keeps so long from now as the time it comes to, and any other time as it is written", () => {
	const once = (at: string): Schedule => ({ kind: "once", at });
	const now = at("2027-01-01T12:00:00Z");
	assert.deepEqual(settledAt(once("+45m"), now), once("2027-01-01T12:45:00Z"));
	assert.deepEqual(settledAt(once("+3d"), now), once("2027-01-04T12:00:00Z"));
	assert.deepEqual(settledAt(once("2027-01-31T09:00"), now), once("2027-01-31T09:00"));
	assert.equal(
		problem(() => settledAt(once("+999999d"), at("9000-01-01T00:00:00Z"))),
		"badTime",
	);
});
