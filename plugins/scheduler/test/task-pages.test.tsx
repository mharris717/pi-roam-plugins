// The scheduler's pages against a stand-in server: a task's screen with each role's buttons, a refusal in the reader's
// words, the edit form, and what a form reads.

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type EpochMs, invalid, sessionOf } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { type MakeState, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import type { ReactNode } from "react";
import {
	type RunRow,
	type TaskChange,
	type TaskId,
	type TaskInput,
	TaskKind,
	type TaskState,
	TaskView,
} from "../contract.ts";
import { draftOf, newDraft, read } from "../draft.ts";
import { PromptEntry } from "../prompt-entry.tsx";
import { SchedulesPane } from "../schedules-pane.tsx";
import { TaskMake } from "../task-fields.tsx";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const talk = sessionOf(ids.workspace("s1"));
const daily = ids.thing("t1", TaskKind) as TaskId;
const at = (iso: string) => Date.parse(iso) as EpochMs;

const TASK: TaskState = {
	session: talk,
	prompt: "Sum up the day.",
	schedule: { kind: "cron", expression: "0 9 * * *" },
	timezone: "UTC",
	quietHours: null,
	model: null,
	enabled: true,
	muted: false,
	nextAt: at("2027-01-02T09:00:00Z"),
	stopped: null,
};

const run = (id: string, part: Partial<RunRow>): RunRow => ({
	run: id as RunRow["run"],
	at: at("2027-01-01T09:00:00Z"),
	cause: "schedule",
	session: talk,
	status: "done",
	reason: null,
	sentAt: at("2027-01-01T09:00:01Z"),
	endedAt: at("2027-01-01T09:00:31Z"),
	...part,
});

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** The task's screen for a holder of `ticks`; what was called on it. */
async function screen(ticks: readonly string[], runs: readonly RunRow[] = [], refuse = false) {
	const task = standInValue<TaskState | null>(TASK);
	const calls: string[] = [];
	const changes: TaskChange[] = [];
	const enabled = (on: boolean) => {
		calls.push(on ? "resume" : "pause");
		task.set({ ...TASK, enabled: on, nextAt: on ? TASK.nextAt : null });
		return null;
	};
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: daily, kind: TaskKind.name, name: "Daily digest", ticks: [...ticks] }],
			},
			serve: [
				standIn(TaskKind, ({ self }) => ({
					task: () => task.watch(self),
					runs: () => standInValue<RunRow[]>([...runs]).watch(self),
					pause: async () => enabled(false),
					resume: async () => enabled(true),
					runNow: async () => {
						if (refuse)
							throw invalid("args", "active", {
								message: { namespace: "rcarmo.scheduler", key: "active", params: [] },
							});
						calls.push("runNow");
						return { run: "r9" as RunRow["run"] };
					},
					update: async (change) => {
						changes.push(change);
						task.set({ ...TASK, prompt: change.prompt ?? TASK.prompt });
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.scheduler", facet: web }],
			address: `/w/${pi}/t/${daily}?view=${TaskView}`,
		},
		context,
	);
	page.render(<Page />);
	await page.screen.findByText("Sum up the day.");
	return { page, calls, changes, hide: () => task.set(null) };
}

it("shows the next run, the schedule and each run's outcome in words", async () => {
	const { page } = await screen(
		["read", "run", "edit"],
		[
			run("r3", { status: "uncertain", reason: "sendUnknown", endedAt: at("2027-01-01T09:02:00Z") }),
			run("r2", { status: "skipped", reason: "muted", sentAt: null }),
			run("r1", { cause: "manual" }),
			run("r0", { at: at("2027-01-01T06:30:00Z") }),
		],
	);
	assert.equal(
		document.querySelector("[data-scheduler-next]")?.getAttribute("data-scheduler-next"),
		String(TASK.nextAt),
	);
	const rows = [...document.querySelectorAll("[data-scheduler-run]")].map((row) => row.textContent ?? "");
	assert.match(rows[0]!, /Unknown.*never sent again by itself/);
	assert.match(rows[1]!, /Skipped.*muted/);
	assert.match(rows[2]!, /Done.*by hand.*took 30 s/);
	assert.match(rows[3]!, /Done.*sent 150 min late.*took 30 s/);
	assert.deepEqual(page.errors, []);
});

it("gives each role its buttons: none to read, all but Edit to run", async () => {
	const { page, calls } = await screen(["read"]);
	assert.ok(page.screen.queryByRole("button", { name: "Run now" }) === null);
	page.behavior.setTicks(daily, ["read", "run"]);
	await page.user.click(await page.screen.findByRole("button", { name: "Run now" }));
	assert.ok(page.screen.queryByRole("button", { name: "Edit" }) === null);
	await page.user.click(page.screen.getByRole("button", { name: "Pause" }));
	await page.screen.findByText("No run is planned");
	await page.user.click(await page.screen.findByRole("button", { name: "Resume" }));
	await page.screen.findByRole("button", { name: "Pause" });
	assert.deepEqual(calls, ["runNow", "pause", "resume"]);
	page.behavior.setTicks(daily, []);
	await waitFor(() => assert.ok(page.screen.queryByText("Sum up the day.") === null));
});

it("shows only its name once its session may not be opened", async () => {
	const { page, hide } = await screen(["read", "run"]);
	hide();
	await page.screen.findByText(/sends to a session you can't open/);
	await page.screen.findByRole("heading", { name: "Daily digest" });
	assert.ok(page.screen.queryByText("Sum up the day.") === null);
	assert.ok(page.screen.queryByRole("button", { name: "Run now" }) === null);
	assert.deepEqual(page.errors, []);
});

it("waits for a run under way before another, and says why one was refused", async () => {
	const { page } = await screen(["read", "run"], [run("r1", { status: "running", endedAt: null })]);
	assert.ok((await page.screen.findByRole("button", { name: "Run now" })).hasAttribute("disabled"));
	await page.close(context);
	const again = await screen(["read", "run"], [], true);
	await again.page.user.click(await again.page.screen.findByRole("button", { name: "Run now" }));
	await again.page.screen.findByText("A run of this task is under way.");
});

it("saves an edit whole, and not while the schedule can't be read", async () => {
	const { page, changes } = await screen(["read", "run", "edit"]);
	await page.user.click(await page.screen.findByRole("button", { name: "Edit" }));
	const cron = document.querySelector<HTMLInputElement>("input[data-scheduler-cron]")!;
	fireEvent.change(cron, { target: { value: "0 25 * * *" } });
	await page.screen.findByText(/This isn't a cron expression/);
	assert.ok(page.screen.getByRole("button", { name: "Save" }).hasAttribute("disabled"));
	fireEvent.change(cron, { target: { value: "30 7 * * mon" } });
	fireEvent.change(page.screen.getByLabelText("Prompt"), { target: { value: "Sum up the week." } });
	await page.user.click(page.screen.getByRole("button", { name: "Save" }));
	await page.screen.findByText("Sum up the week.");
	assert.deepEqual(changes, [
		{
			session: talk,
			prompt: "Sum up the week.",
			schedule: { kind: "cron", expression: "30 7 * * mon" },
			timezone: "UTC",
			quietHours: null,
			model: null,
			muted: false,
		},
	]);
});

it("reads a form: what is missing first, then the task and its next run", () => {
	const now = at("2027-01-01T12:00:00Z");
	const draft = { ...newDraft("", { timezone: "UTC" }), expression: "0 23 * * *" };
	const text = (part: Partial<typeof draft>) => {
		const reading = read({ ...draft, session: talk, prompt: "Go.", ...part }, now);
		return reading.kind === "ready" ? new Date(reading.nextAt).toISOString().slice(0, 16) : reading.text;
	};
	assert.equal(text({ session: "" }), "needSession");
	assert.equal(text({ prompt: "  " }), "needPrompt");
	assert.equal(text({ kind: "every", minutes: "1.5" }), "needMinutes");
	assert.equal(text({ otherModel: true }), "needModel");
	assert.equal(text({ timezone: "Mars" }), "badTimeZone");
	assert.equal(text({ kind: "once", at: "2027-01-01T11:00" }), "past");
	assert.equal(text({ quiet: "skip" }), "never");
	assert.equal(text({ quiet: "defer" }), "2027-01-02T07:00");
	assert.equal(text({}), "2027-01-01T23:00");
});

it("edits a one-time task on its time zone's clock, whatever offset it was written with", () => {
	const draft = draftOf({
		...TASK,
		timezone: "Europe/Lisbon",
		schedule: { kind: "once", at: "2027-07-01T10:00:00+02:00" },
	});
	assert.equal(draft.at, "2027-07-01T09:00");
});

/** A place with two sessions, `talk` and one the reader only looks at, and tasks above and in them, by session. */
async function around(node: ReactNode) {
	const session = SessionWorkspace.name;
	const other = sessionOf(ids.workspace("s2"));
	const theirs = ids.thing("t2", TaskKind) as TaskId;
	const secret = ids.thing("t3", TaskKind) as TaskId;
	const states: Record<string, TaskState | null> = {
		[daily]: TASK,
		[theirs]: { ...TASK, session: other },
		[secret]: null,
	};
	const thing = (id: TaskId, name: string) => ({ thing: id, kind: TaskKind.name, name, ticks: ["read", "run"] });
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				role: "editor",
				things: [thing(daily, "Daily digest"), thing(theirs, "Another's"), thing(secret, "Hidden")],
				children: [
					{
						workspace: talk,
						kind: session,
						name: "Talk",
						role: "editor",
						makes: [TaskKind.name],
					},
					{ workspace: other, kind: session, name: "Only looked at", role: "viewer" },
				],
			},
			serve: [
				standIn(TaskKind, ({ self, thing }) => ({
					task: () => standInValue(states[thing] ?? null).watch(self),
					runs: () => standInValue<RunRow[]>([]).watch(self),
					pause: async () => null,
					resume: async () => null,
					runNow: async () => ({ run: "r9" as RunRow["run"] }),
					update: async () => null,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.scheduler", facet: web }],
			address: `/w/${pi}/${talk}`,
		},
		context,
	);
	page.render(node);
	return page;
}

it("lists beside a session the tasks that send to it, from above too, and no other's", async () => {
	const page = await around(
		<SchedulesPane conversation={ROOT_CONVERSATION} route={undefined as never} session={talk} />,
	);
	const row = await page.screen.findByRole("link", { name: /Daily digest/ });
	assert.match(row.textContent ?? "", /0 9 \* \* \*/);
	assert.match(row.getAttribute("href") ?? "", new RegExp(`${daily}`));
	assert.ok(page.screen.queryByText("Another's") === null);
	assert.ok(page.screen.queryByText("Hidden") === null);
	await page.user.click(await page.screen.findByRole("button", { name: "New scheduled task" }));
	await page.screen.findByText("Write the prompt to send.");
	assert.ok(page.screen.getByRole("button", { name: "Create" }).hasAttribute("disabled"));
	fireEvent.change(page.screen.getByLabelText("Prompt"), { target: { value: "Go." } });
	await waitFor(() => assert.ok(!page.screen.getByRole("button", { name: "Create" }).hasAttribute("disabled")));
	assert.deepEqual(page.errors, []);
});

it("makes a task above sessions for one picked of those the reader may send to", async () => {
	const states: MakeState<TaskInput>[] = [];
	const page = await around(<TaskMake blocked={false} onState={(state) => void states.push(state)} workspace={pi} />);
	const last = () => states.at(-1);
	await waitFor(() => assert.deepEqual(last(), { kind: "missing", line: "Choose the session to send to." }));
	await page.user.click(document.querySelector<HTMLElement>("[data-scheduler-session]")!);
	const pick = await page.screen.findByText("Talk");
	assert.ok(page.screen.queryByText("Only looked at") === null);
	await page.user.click(pick);
	await waitFor(() => assert.deepEqual(last(), { kind: "missing", line: "Write the prompt to send." }));
	fireEvent.change(page.screen.getByLabelText("Prompt"), { target: { value: "Go." } });
	await waitFor(() => assert.equal(last()?.kind, "ready"));
	const made = last();
	assert.ok(made?.kind === "ready" && made.input.session === talk && made.input.prompt === "Go.");
	assert.deepEqual(page.errors, []);
});

it("draws a scheduled prompt as one, a link to its task while that can be found", async () => {
	const entry = (task: TaskId) => ({
		kind: "rcarmo.scheduler.prompt",
		data: { task, run: "r1" as RunRow["run"], name: "Daily digest", prompt: "Sum up the day." },
	});
	const drawn = (task: TaskId) => (
		<PromptEntry committed={undefined} conversation={ROOT_CONVERSATION} entry={entry(task)} session={talk} />
	);
	const page = await around(
		<>
			{drawn(daily)}
			{drawn(ids.thing("gone", TaskKind) as TaskId)}
		</>,
	);
	const link = await page.screen.findByRole("link", { name: "Scheduled prompt" });
	assert.match(link.getAttribute("href") ?? "", new RegExp(`${daily}`));
	assert.equal(page.screen.getAllByText("Scheduled prompt").length, 2);
	assert.equal(page.screen.getAllByRole("link").length, 1);
	assert.equal(page.screen.getAllByText("Sum up the day.").length, 2);
	assert.deepEqual(page.errors, []);
});
