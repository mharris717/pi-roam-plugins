// When scheduled runs are due. Times are the server's own local ones, so a run stays at its hour through a change to
// or from daylight saving time.

import type { Schedule } from "./contract.ts";

/** The first time of `schedule` after `after`; `undefined` for one that is off. */
export function nextRun({ every, at, weekday }: Schedule, after: Date): Date | undefined {
	const [hour = 0, minute = 0] = at.split(":").map(Number);
	const time = new Date(after);
	time.setSeconds(0, 0);
	switch (every) {
		case "off":
			return undefined;
		case "hourly":
			time.setMinutes(minute);
			// Added to the instant, not the local hour: the hour a clock change repeats is two runs.
			while (time <= after) time.setTime(time.getTime() + 3_600_000);
			return time;
		case "daily":
			time.setHours(hour, minute);
			if (time <= after) time.setDate(time.getDate() + 1);
			break;
		case "weekly":
			time.setHours(hour, minute);
			time.setDate(time.getDate() + ((weekday - time.getDay() + 7) % 7));
			if (time <= after) time.setDate(time.getDate() + 7);
			break;
		case "monthly":
			time.setHours(hour, minute);
			time.setDate(1);
			if (time <= after) time.setMonth(time.getMonth() + 1);
			break;
	}
	// The day moved: an hour a clock change skipped on the first day is there again.
	time.setHours(hour, minute);
	return time;
}

/** The first time of `schedule` counted from `fired` (when it last ran or was set). */
export function dueAt(schedule: Schedule, fired: string): Date | undefined {
	const from = new Date(fired);
	return Number.isNaN(from.getTime()) ? undefined : nextRun(schedule, from);
}
