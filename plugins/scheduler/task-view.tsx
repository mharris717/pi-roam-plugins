// A task's screen: when it runs next, what it sends where, its buttons for who holds them, and its run log.

import { Button, Chip, Heading } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	type Held,
	RowHeading,
	RowList,
	RowNote,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	useNarrowViewport,
	useTargetNames,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMemo, useState } from "react";
import type { RunRow, RunStatus, TaskKind, TaskState } from "./contract.ts";
import { draftOf } from "./draft.ts";
import { messages } from "./messages.ts";
import styles from "./scheduler.module.css";
import { TaskFields, useReading, useSessions } from "./task-fields.tsx";
import { nextText, quietText, REASON_TEXT, STATUS_TEXT, scheduleText, stateText, whenText } from "./words.ts";

/** What the screen reads of its task. */
export const TASK_READ = ["task", "runs"] as const;

type TaskHeld = Held<typeof TaskKind.contract, typeof TASK_READ>;

/** The screen (see the file's head). */
export function TaskScreen({ held, workspace, thing }: ThingViewProps<typeof TaskKind, typeof TASK_READ>) {
	const { t } = useMessages(messages);
	const [editing, setEditing] = useState(false);
	const { task, runs } = held.data;
	// A phone's title bar names it already.
	const narrow = useNarrowViewport();
	const asked = useMemo(() => ({ things: [thing], at: workspace }), [thing, workspace]);
	const name = useTargetNames(asked).things.get(thing)?.name;
	if (task === null)
		return (
			<div className={styles.screen} data-scheduler-hidden="">
				{narrow ? null : (
					<Heading level={1} size={3}>
						{name ?? t("kindTitle")}
					</Heading>
				)}
				<RowNote>{t("hiddenTask")}</RowNote>
			</div>
		);
	if (editing && held.can.edit !== undefined)
		return (
			<div className={styles.screen}>
				<TaskEdit held={held} onDone={() => setEditing(false)} task={task} workspace={workspace} />
			</div>
		);
	return (
		<div className={styles.screen} data-scheduler-task="">
			{narrow ? null : (
				<Heading level={1} size={3}>
					{name ?? t("kindTitle")}
				</Heading>
			)}
			<section className={styles.next}>
				<span className={styles.label}>{t("nextHeading")}</span>
				<p className={styles.nextTime} data-scheduler-next={task.nextAt ?? ""}>
					{nextText(task, t)}
				</p>
				<TaskButtons held={held} onEdit={() => setEditing(true)} task={task} />
			</section>
			<TaskDetails task={task} />
			<section className={styles.section}>
				<RowHeading>{t("runsHeading")}</RowHeading>
				{runs.length === 0 ? (
					<RowNote>{t("runsNone")}</RowNote>
				) : (
					<ol className={styles.runs} data-scheduler-runs="">
						{runs.map((run) => (
							<Run key={run.run} run={run} timezone={task.timezone} />
						))}
					</ol>
				)}
			</section>
		</div>
	);
}

/** Pause or Resume, Run now and Edit, each for who holds it. */
function TaskButtons({
	held,
	task,
	onEdit,
}: {
	readonly held: TaskHeld;
	readonly task: TaskState;
	readonly onEdit: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { run, edit } = held.can;
	const { runs } = held.data;
	if (run === undefined && edit === undefined) return <RowNote>{t("readOnly")}</RowNote>;
	const on = task.enabled && task.stopped === null;
	const underWay = runs.some(({ endedAt }) => endedAt === null);
	return (
		<>
			<div className={styles.buttons}>
				{run === undefined ? null : (
					<>
						<Button
							data-scheduler-run-now=""
							disabled={action.pending || underWay}
							onClick={() => action.run((ctx) => run.runNow({}, ctx))}
						>
							{t("runNow")}
						</Button>
						<Button
							data-scheduler-toggle={on ? "pause" : "resume"}
							disabled={action.pending}
							hierarchy="secondary"
							onClick={() => action.run((ctx) => (on ? run.pause(ctx) : run.resume(ctx)))}
						>
							{t(on ? "pause" : "resume")}
						</Button>
					</>
				)}
				{edit === undefined ? null : (
					<Button data-scheduler-edit="" disabled={action.pending} hierarchy="secondary" onClick={onEdit}>
						{t("edit")}
					</Button>
				)}
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}

/** What the task sends, where and when. */
function TaskDetails({ task }: { readonly task: TaskState }) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.section}>
			<RowHeading>{t("detailsHeading")}</RowHeading>
			<p className={styles.prompt} data-scheduler-prompt-text="">
				{task.prompt}
			</p>
			<RowList>
				<ValueRow data={{ "data-scheduler-state": "" }} label={t("state")} value={stateText(task, t)} />
				<SessionRow session={task.session} />
				<ValueRow label={t("schedule")} value={scheduleText(task, t)} />
				<ValueRow label={t("timezone")} value={task.timezone} />
				<ValueRow label={t("quietHours")} value={quietText(task.quietHours, t)} />
				{task.model === null ? (
					<ValueRow label={t("model")} value={t("modelDefault")} />
				) : (
					<ModelRow model={task.model} session={task.session} />
				)}
			</RowList>
		</section>
	);
}

/** The task's own model, by its name where the session's models are known to the reader, else by its id. */
function ModelRow({ model, session }: { readonly model: ModelChoice; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const models = useSessionModels(session, "own");
	const provider = models.kind === "ready" ? models.rows.find((row) => row.provider === model.provider) : undefined;
	const name = provider?.models.find((row) => row.model === model.model)?.name;
	return <ValueRow data={{ "data-scheduler-model": model.model }} label={t("model")} value={name ?? model.model} />;
}

const NAME = ["info"] as const;

/** The session the task sends to, a link for who may open it. */
function SessionRow({ session }: { readonly session: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useWorkspace(session, NAME);
	if (hold.kind !== "ready") return <ValueRow label={t("session")} value={session} />;
	return (
		<ValueRow
			data={{ "data-scheduler-open-session": "" }}
			href={links.href({ kind: "workspace", workspace: session })}
			label={t("session")}
			value={hold.held.data.info.name}
		/>
	);
}

const LOOK = {
	queued: "neutral",
	sending: "neutral",
	running: "neutral",
	done: "positive",
	failed: "negative",
	stopped: "neutral",
	skipped: "neutral",
	uncertain: "warning",
} as const satisfies Record<RunStatus, "neutral" | "positive" | "warning" | "negative">;

/** How many minutes after it was due a run counts as late: the server was down, or its session was busy. */
const LATE_MIN = 2;

/** One run of the log. */
function Run({ run, timezone }: { readonly run: RunRow; readonly timezone: string }) {
	const { t } = useMessages(messages);
	const { status, reason, at, cause, sentAt, endedAt } = run;
	const facts = [whenText(at, timezone)];
	if (cause === "manual") facts.push(t("byHand"));
	const late = sentAt === null || cause === "manual" ? 0 : Math.floor((sentAt - at) / 60_000);
	if (late >= LATE_MIN) facts.push(t("sentLate", String(late)));
	if (status === "done" && sentAt !== null && endedAt !== null) {
		const seconds = Math.max(1, Math.round((endedAt - sentAt) / 1000));
		facts.push(
			seconds < 120 ? t("tookSeconds", String(seconds)) : t("tookMinutes", String(Math.round(seconds / 60))),
		);
	}
	return (
		<li className={styles.run} data-scheduler-run={status}>
			<span>
				<Chip.Root semantic={LOOK[status]} variant="soft">
					<Chip.Label>{t(STATUS_TEXT[status])}</Chip.Label>
				</Chip.Root>
			</span>
			<span>{facts.join(" · ")}</span>
			{reason === null ? null : <span className={styles.why}>{t(REASON_TEXT[reason])}</span>}
		</li>
	);
}

/** The task's fields, saved whole. */
function TaskEdit({
	held,
	task,
	workspace,
	onDone,
}: {
	readonly held: TaskHeld;
	readonly task: TaskState;
	readonly workspace: WorkspaceId;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [draft, setDraft] = useState(() => draftOf(task));
	const sessions = useSessions(workspace);
	const reading = useReading(draft, sessions);
	const save = async () => {
		const edit = held.can.edit;
		if (reading.kind !== "ready" || edit === undefined) return;
		const { input } = reading;
		const saved = await action.run((ctx) =>
			edit.update(
				{ ...input, quietHours: input.quietHours ?? null, model: input.model ?? null, muted: input.muted ?? false },
				ctx,
			),
		);
		if (saved.kind === "done") onDone();
	};
	return (
		<>
			<TaskFields
				lacks
				disabled={action.pending}
				draft={draft}
				onChange={setDraft}
				reading={reading}
				sessions={sessions}
			/>
			<ErrorLine text={action.error} />
			<div className={styles.buttons}>
				<Button data-scheduler-save="" disabled={reading.kind !== "ready"} onClick={save} pending={action.pending}>
					{t("save")}
				</Button>
				<Button disabled={action.pending} hierarchy="secondary" onClick={onDone}>
					{t("cancel")}
				</Button>
			</div>
		</>
	);
}
