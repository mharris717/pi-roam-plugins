// What a task's form holds while it is filled in: texts as typed, read into a task's fields once they say one.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { EVERY_MAX, type QuietHours, type Schedule, type TaskInput, type TaskState } from "./contract.ts";
import { clockAt, nextRun, planOf, ScheduleError, type ScheduleProblem } from "./schedule.ts";

/** A form's fields as typed. */
export type Draft = {
	readonly session: SessionId | "";
	readonly prompt: string;
	readonly kind: Schedule["kind"];
	readonly expression: string;
	readonly minutes: string;
	readonly at: string;
	readonly timezone: string;
	readonly quiet: "off" | QuietHours["mode"];
	readonly from: string;
	readonly to: string;
	readonly otherModel: boolean;
	readonly model: ModelChoice | null;
	readonly muted: boolean;
};

/** What a draft says: a task and its next run, or the text saying what is missing or wrong. */
export type Reading =
	| { readonly kind: "ready"; readonly input: TaskInput; readonly nextAt: number }
	| { readonly kind: "missing"; readonly text: ScheduleProblem | Missing };

/** What a draft can lack. */
type Missing = "needSession" | "needPrompt" | "needMinutes" | "needModel";

/** The time zone the reader's own clock is in. */
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** A new task's draft: weekday mornings, or once an hour from now, sending to `session`. */
export function newDraft(session: SessionId | "", prefill: Partial<TaskInput> = {}): Draft {
	const timezone = prefill.timezone ?? HERE;
	const empty: Draft = {
		session,
		prompt: "",
		kind: "cron",
		expression: "0 9 * * mon-fri",
		minutes: "60",
		at: clockAt(Date.now() + 3_600_000, timezone),
		timezone,
		quiet: "off",
		from: "22:00",
		to: "07:00",
		otherModel: false,
		model: null,
		muted: prefill.muted ?? false,
	};
	return {
		...empty,
		session: prefill.session ?? session,
		prompt: prefill.prompt ?? "",
		...scheduleDraft(prefill.schedule, timezone),
		...quietDraft(prefill.quietHours ?? null),
		...modelDraft(prefill.model ?? null),
	};
}

/** The draft `task` is edited from. */
export function draftOf(task: TaskState): Draft {
	return newDraft(task.session, {
		session: task.session,
		prompt: task.prompt,
		schedule: task.schedule,
		timezone: task.timezone,
		muted: task.muted,
		...(task.quietHours === null ? {} : { quietHours: task.quietHours }),
		...(task.model === null ? {} : { model: task.model }),
	});
}

/** What `draft` says at `now` (see `Reading`). */
export function read(draft: Draft, now: number): Reading {
	const { session, timezone, quiet, from, to, model, otherModel, muted } = draft;
	const missing = (text: ScheduleProblem | Missing): Reading => ({ kind: "missing", text });
	if (session === "") return missing("needSession");
	if (draft.prompt.trim() === "") return missing("needPrompt");
	const schedule = scheduleOf(draft);
	if (schedule === undefined) return missing("needMinutes");
	if (otherModel && model === null) return missing("needModel");
	const quietHours = quiet === "off" ? undefined : { from, to, mode: quiet };
	try {
		const nextAt = nextRun(planOf(schedule, timezone, quietHours ?? null, now), now);
		if (nextAt === null) return missing(schedule.kind === "once" ? "past" : "never");
		const input: TaskInput = {
			session,
			prompt: draft.prompt,
			schedule,
			timezone,
			...(quietHours === undefined ? {} : { quietHours }),
			...(otherModel && model !== null ? { model } : {}),
			...(muted ? { muted } : {}),
		};
		return { kind: "ready", input, nextAt };
	} catch (error) {
		if (error instanceof ScheduleError) return missing(error.problem);
		throw error;
	}
}

/** The schedule `draft` names; `undefined`: its minutes aren't a number of minutes. */
function scheduleOf({ kind, expression, minutes, at }: Draft): Schedule | undefined {
	switch (kind) {
		case "cron":
			return { kind, expression: expression.trim() };
		case "once":
			return { kind, at };
		case "every": {
			const every = /^\d{1,6}$/.test(minutes.trim()) ? Number(minutes) : 0;
			return every >= 1 && every <= EVERY_MAX ? { kind, minutes: every } : undefined;
		}
	}
}

function scheduleDraft(schedule: Schedule | undefined, timezone: string): Partial<Draft> {
	switch (schedule?.kind) {
		case undefined:
			return {};
		case "cron":
			return { kind: "cron", expression: schedule.expression };
		case "every":
			return { kind: "every", minutes: String(schedule.minutes) };
		case "once":
			return { kind: "once", at: fieldTime(schedule, timezone) };
	}
}

/** `schedule`'s time as a date field takes it: on `timezone`'s clock, whatever offset it is written with. */
function fieldTime(schedule: Schedule & { readonly kind: "once" }, timezone: string): string {
	try {
		const at = nextRun(planOf(schedule, timezone, null, 0), 0);
		return at === null ? "" : clockAt(at, timezone);
	} catch {
		return "";
	}
}

function quietDraft(quiet: QuietHours | null): Partial<Draft> {
	return quiet === null ? {} : { quiet: quiet.mode, from: quiet.from, to: quiet.to };
}

function modelDraft(model: ModelChoice | null): Partial<Draft> {
	return model === null ? {} : { otherModel: true, model };
}
