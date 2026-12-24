// How a page says a task's schedule, state and runs: message keys, and times on a time zone's clock.

import type { Messages, Translator } from "@earendil-works/pi-roam/v1";
import type { QuietHours, RunReason, RunStatus, Schedule, StopReason, TaskState } from "./contract.ts";
import type { messages } from "./messages.ts";
import { nextRun, planOf } from "./schedule.ts";

/** The texts' function, as `useMessages(messages)` gives it. */
export type Words = typeof messages extends Messages<infer N, infer M> ? Translator<N, M> : never;

/** Each run status's text. */
export const STATUS_TEXT = {
	queued: "runQueued",
	sending: "runSending",
	running: "runRunning",
	done: "runDone",
	failed: "runFailed",
	stopped: "runStopped",
	skipped: "runSkipped",
	uncertain: "runUncertain",
} as const satisfies Record<RunStatus, string>;

/** Each run reason's text. */
export const REASON_TEXT = {
	muted: "whyMuted",
	overlap: "whyOverlap",
	paused: "whyPaused",
	sessionArchived: "whySessionArchived",
	taskArchived: "whyTaskArchived",
	sessionBusy: "whySessionBusy",
	sessionRemoved: "whySessionRemoved",
	accessLost: "whyAccessLost",
	modelGone: "whyModelGone",
	refused: "whyRefused",
	noAnswer: "whyNoAnswer",
	sendUnknown: "whySendUnknown",
	noReport: "whyNoReport",
} as const satisfies Record<RunReason, string>;

const STOP_TEXT = {
	finished: "stateFinished",
	sessionRemoved: "stateSessionRemoved",
	accessLost: "stateAccessLost",
	modelGone: "stateModelGone",
	failing: "stateFailing",
} as const satisfies Record<StopReason, string>;

/** `time` on `timezone`'s clock, in the reader's language. */
export function whenText(time: number, timezone: string): string {
	return new Intl.DateTimeFormat(undefined, {
		timeZone: timezone,
		weekday: "short",
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	}).format(time);
}

/** `schedule` in words; a cron expression as it is written. */
export function scheduleText({ schedule, timezone }: Pick<TaskState, "schedule" | "timezone">, t: Words): string {
	switch (schedule.kind) {
		case "cron":
			return schedule.expression;
		case "every":
			return schedule.minutes === 1 ? t("everyMinute") : t("everyMinutes", String(schedule.minutes));
		case "once":
			return t("onceAt", onceText(schedule, timezone));
	}
}

/** A one-time schedule's time as every other is shown; as it is written when this page can't read it. */
function onceText(schedule: Schedule & { readonly kind: "once" }, timezone: string): string {
	try {
		const at = nextRun(planOf(schedule, timezone, null, 0), 0);
		return at === null ? schedule.at : whenText(at, timezone);
	} catch {
		return schedule.at;
	}
}

/** `quiet` in words. */
export function quietText(quiet: QuietHours | null, t: Words): string {
	if (quiet === null) return t("quietOff");
	return t(quiet.mode === "defer" ? "quietDeferred" : "quietSkipped", quiet.from, quiet.to);
}

/** Where `task` stands, in words. */
export function stateText({ stopped, enabled, muted }: TaskState, t: Words): string {
	if (stopped !== null) return t(STOP_TEXT[stopped]);
	if (!enabled) return t("statePaused");
	return t(muted ? "stateMuted" : "stateOn");
}

/** `task`'s next run in words, or that there is none. */
export function nextText({ nextAt, timezone }: TaskState, t: Words): string {
	return nextAt === null ? t("nextNone") : t("nextIn", whenText(nextAt, timezone), timezone);
}
