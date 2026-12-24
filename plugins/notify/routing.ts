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
	summary: "normal",
	test: "normal",
};

/** The switch of `settings` each event answers to; a test and a summary answer to none. */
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
		case "summary":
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
	if (event === "test" || event === "summary") return undefined;
	if (!switchedOn(settings, event)) return "off";
	if (PRIORITIES.indexOf(priority) < PRIORITIES.indexOf(settings.minPriority)) return "priority";
	if (isQuiet(settings.quiet, now) && !(priority === "high" && settings.quiet.highPasses)) return "quiet-hours";
	return undefined;
}

/** Whether `settings` skip a finished run that took `tookMs`; one whose start nobody saw is told. */
export function tooShort(settings: ChannelSettings, tookMs: number | undefined): boolean {
	return tookMs !== undefined && tookMs < settings.minRunSeconds * 1000;
}

/** `ms` as a person says it: "45 s", "4 min 12 s", "1 h 5 min". */
export function durationText(ms: number): string {
	const seconds = Math.floor(ms / 1000);
	const minutes = Math.floor(seconds / 60);
	const hours = Math.floor(minutes / 60);
	const parts =
		hours > 0
			? [`${hours} h`, minutes % 60 > 0 ? `${minutes % 60} min` : ""]
			: [minutes > 0 ? `${minutes} min` : "", seconds % 60 > 0 || minutes === 0 ? `${seconds % 60} s` : ""];
	return parts.filter((part) => part !== "").join(" ");
}

/** The most reminders of one wait. */
export const MAX_REMINDERS = 3;

/** Which channels were reminded of which waiting session, and how often. */
export class Reminders {
	readonly #waits = new Map<
		string,
		{ readonly since: number; readonly channels: Map<string, { readonly sent: number; readonly last: number }> }
	>();

	/** Session `session` began to wait at `now`, or asks something new. */
	start(session: string, now: number): void {
		this.#waits.set(session, { since: now, channels: new Map() });
	}

	/** The sessions still waiting, as `waiting` says; the others are forgotten. */
	open(waiting: (session: string) => boolean): readonly string[] {
		for (const session of this.#waits.keys()) if (!waiting(session)) this.#waits.delete(session);
		return [...this.#waits.keys()];
	}

	/** Whether `channel`, reminding every `minutes`, is due one about `session` at `now`; it counts as sent then. */
	take(session: string, channel: string, minutes: number, now: number): boolean {
		const wait = this.#waits.get(session);
		if (wait === undefined || minutes === 0) return false;
		const { sent, last } = wait.channels.get(channel) ?? { sent: 0, last: wait.since };
		if (sent >= MAX_REMINDERS || now < last + minutes * 60_000) return false;
		wait.channels.set(channel, { sent: sent + 1, last: now });
		return true;
	}

	/** Begins `channel`'s time to the next reminder about `session` anew at `now`, without counting one. */
	postpone(session: string, channel: string, now: number): void {
		const wait = this.#waits.get(session);
		wait?.channels.set(channel, { sent: wait.channels.get(channel)?.sent ?? 0, last: now });
	}
}
