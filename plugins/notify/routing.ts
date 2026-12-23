// Whether a channel's settings let a notification through: pure, by the clock it is given.

import {
	type ChannelSettings,
	type HeldWhy,
	type NotifyEvent,
	PRIORITIES,
	type Priority,
	type QuietHours,
} from "./contract.ts";

/** What each event matters where nobody says otherwise. */
export const EVENT_PRIORITY: Readonly<Record<NotifyEvent, Priority>> = {
	completed: "normal",
	failed: "high",
	"needs-you": "high",
	nudge: "normal",
	test: "normal",
};

/** The switch of `settings` each event answers to; a test answers to none. */
function switchedOn(settings: ChannelSettings, event: NotifyEvent): boolean {
	switch (event) {
		case "completed":
			return settings.completed;
		case "failed":
			return settings.failed;
		case "needs-you":
			return settings.needsYou;
		case "nudge":
			return settings.nudges;
		case "test":
			return true;
	}
}

/** Whether `timeZone` is one this runtime knows. */
export function knownTimeZone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-GB", { timeZone });
		return true;
	} catch {
		return false;
	}
}

/** The wall-clock time `HH:MM` at `now` in `timeZone`. */
export function clockAt(now: number, timeZone: string): string {
	return new Intl.DateTimeFormat("en-GB", {
		timeZone,
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).format(now);
}

/** Whether `now` is in `quiet`: from its start up to its end, over midnight when it ends before it starts. */
export function isQuiet(quiet: QuietHours, now: number): boolean {
	if (!quiet.on || quiet.start === quiet.end) return false;
	const clock = clockAt(now, quiet.timeZone);
	return quiet.start < quiet.end
		? clock >= quiet.start && clock < quiet.end
		: clock >= quiet.start || clock < quiet.end;
}

/** Why `settings` hold back a notification of `event` at `priority` now; `undefined`: it goes. */
export function heldBack(
	settings: ChannelSettings,
	event: NotifyEvent,
	priority: Priority,
	now: number,
): HeldWhy | undefined {
	if (event === "test") return undefined;
	if (!switchedOn(settings, event)) return "off";
	if (PRIORITIES.indexOf(priority) < PRIORITIES.indexOf(settings.minPriority)) return "priority";
	if (isQuiet(settings.quiet, now) && !(priority === "high" && settings.quiet.highPasses)) return "quiet-hours";
	return undefined;
}
