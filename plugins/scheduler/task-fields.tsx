// A task's fields, for the make step, a task's Edit and the Schedules pane: one draft, drawn as rows, with the next run
// it makes or what it still lacks under them.

import { TextArea } from "@earendil-works/elanor-react";
import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	InputRow,
	type MakeProps,
	type MakeState,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	useMakeState,
	useMessages,
	useRolePlaces,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useId, useMemo, useState } from "react";
import type { TaskInput } from "./contract.ts";
import { type Draft, newDraft, type Reading, read } from "./draft.ts";
import { messages } from "./messages.ts";
import styles from "./scheduler.module.css";
import { whenText } from "./words.ts";

/** The kind's make step: the fields, sending by default to the session it is made in. */
export function TaskMake({ workspace, prefill, blocked, onState }: MakeProps<TaskInput>) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(() => newDraft("", prefill));
	const sessions = useSessions(workspace);
	const reading = useReading(draft, sessions);
	useMakeState(onState, (): MakeState<TaskInput> => {
		if (sessions === undefined) return { kind: "waiting" };
		if (reading.kind === "ready") return { kind: "ready", input: reading.input };
		return { kind: "missing", line: t(reading.text) };
	}, [sessions, reading, t]);
	return (
		<TaskFields
			disabled={blocked}
			lacks={false}
			draft={draft}
			onChange={setDraft}
			reading={reading}
			sessions={sessions}
		/>
	);
}

/** The sessions a task at a workspace can send to, named by their paths, and the workspace itself when it is one; `undefined`: loading. */
export type Sessions = {
	readonly rows: readonly { readonly session: SessionId; readonly name: string }[];
	readonly own: SessionId | undefined;
};

/** The sessions at or below `workspace` the reader may send to: itself when it is one (see `Sessions`). */
export function useSessions(workspace: WorkspaceId): Sessions | undefined {
	const places = useRolePlaces(workspace, ANY_KIND);
	const found = places.kind === "ready" ? places.rows : undefined;
	const loading = places.kind === "loading";
	return useMemo(() => {
		if (loading) return undefined;
		const rows = (found ?? []).flatMap(({ workspace: at, kind, role, path }) => {
			if (kind !== SessionWorkspace.name || role === "viewer") return [];
			// The path starts at Pi, which holds them all: from the topmost place below it on.
			const name = path
				.slice(at === workspace ? -1 : 1)
				.map((step) => step.name)
				.join(" › ");
			return [{ session: sessionOf(at), name }];
		});
		rows.sort((one, other) => one.name.localeCompare(other.name));
		return { rows, own: rows.find(({ session }) => session === workspace)?.session };
	}, [found, loading, workspace]);
}

const ANY_KIND = {} as const;

/** What `draft` says now, sending to `sessions`' own session when it names none. */
export function useReading(draft: Draft, sessions: Sessions | undefined): Reading {
	const own = sessions?.own;
	return useMemo(
		() => read(draft.session === "" && own !== undefined ? { ...draft, session: own } : draft, Date.now()),
		[draft, own],
	);
}

/** What `TaskFields` takes: the draft and how to change it, what it says, and the sessions it can send to. */
type TaskFieldsProps = {
	readonly draft: Draft;
	readonly onChange: (draft: Draft) => void;
	readonly reading: Reading;
	readonly sessions: Sessions | undefined;
	readonly disabled: boolean;
	/** Whether they say what the draft lacks; not where the form around them does. */
	readonly lacks: boolean;
};

/** The fields (see the file's head). */
export function TaskFields({ draft, onChange, reading, sessions, disabled, lacks }: TaskFieldsProps) {
	const { t } = useMessages(messages);
	const promptId = useId();
	const change = (part: Partial<Draft>) => {
		if (!disabled) onChange({ ...draft, ...part });
	};
	const session = draft.session === "" ? sessions?.own : draft.session;
	return (
		<div className={styles.fields} data-scheduler-fields="">
			<div className={styles.promptField}>
				<label className={styles.label} htmlFor={promptId}>
					{t("prompt")}
				</label>
				<TextArea
					className={styles.promptInput!}
					data-scheduler-prompt=""
					disabled={disabled}
					id={promptId}
					onValueChange={(prompt) => change({ prompt })}
					placeholder={t("promptPlaceholder")}
					rows={4}
					value={draft.prompt}
				/>
			</div>
			<RowList>
				{sessions !== undefined && sessions.own === undefined ? (
					<PickRow<string>
						data={{ "data-scheduler-session": session ?? "" }}
						label={t("session")}
						onPick={(picked) => change({ session: picked as SessionId, model: null })}
						options={sessions.rows.map(({ session, name }) => ({ value: session, label: name }))}
						placeholder={t(session === undefined ? "sessionPick" : "sessionHidden")}
						value={session ?? ""}
					/>
				) : null}
				<PickRow
					data={{ "data-scheduler-kind": draft.kind }}
					label={t("schedule")}
					onPick={(kind) => change({ kind })}
					options={[
						{ value: "cron", label: t("kindCron") },
						{ value: "every", label: t("kindEvery") },
						{ value: "once", label: t("kindOnce") },
					]}
					presentation="dropdown"
					value={draft.kind}
				/>
				{draft.kind === "cron" ? (
					<InputRow
						data={{ "data-scheduler-cron": "" }}
						description={t("cronNote")}
						label={t("cron")}
						onChange={(expression) => change({ expression })}
						placeholder="0 9 * * mon-fri"
						value={draft.expression}
					/>
				) : null}
				{draft.kind === "every" ? (
					<InputRow
						data={{ "data-scheduler-minutes": "" }}
						label={t("minutes")}
						onChange={(minutes) => change({ minutes })}
						value={draft.minutes}
					/>
				) : null}
				{draft.kind === "once" ? (
					<ClockRow label={t("at")} onChange={(at) => change({ at })} type="datetime-local" value={draft.at} />
				) : null}
				<InputRow
					data={{ "data-scheduler-timezone": "" }}
					label={t("timezone")}
					onChange={(timezone) => change({ timezone: timezone.trim() })}
					placeholder="Europe/Lisbon"
					value={draft.timezone}
				/>
				<PickRow
					data={{ "data-scheduler-quiet": draft.quiet }}
					label={t("quietHours")}
					onPick={(quiet) => change({ quiet })}
					options={[
						{ value: "off", label: t("quietOff") },
						{ value: "defer", label: t("quietDefer") },
						{ value: "skip", label: t("quietSkip") },
					]}
					presentation="dropdown"
					value={draft.quiet}
				/>
				{draft.quiet === "off" ? null : (
					<>
						<ClockRow
							label={t("quietFrom")}
							onChange={(from) => change({ from })}
							type="time"
							value={draft.from}
						/>
						<ClockRow label={t("quietTo")} onChange={(to) => change({ to })} type="time" value={draft.to} />
					</>
				)}
				<SwitchRow
					checked={draft.muted}
					data={{ "data-scheduler-mute": "" }}
					description={t("mutedNote")}
					label={t("muted")}
					onChange={(muted) => change({ muted })}
				/>
				<SwitchRow
					checked={draft.otherModel}
					data={{ "data-scheduler-other-model": "" }}
					description={t("otherModelNote")}
					label={t("otherModel")}
					onChange={(otherModel) => change({ otherModel })}
				/>
				{draft.otherModel && session !== undefined ? (
					<ModelRows draft={draft} onChange={change} session={session} />
				) : null}
			</RowList>
			{reading.kind === "ready" ? (
				<RowNote data={{ "data-scheduler-preview": String(reading.nextAt) }}>
					{t("preview", t("nextIn", whenText(reading.nextAt, draft.timezone), draft.timezone))}
				</RowNote>
			) : lacks ? (
				<RowNote data={{ "data-scheduler-missing": reading.text }}>{t(reading.text)}</RowNote>
			) : null}
		</div>
	);
}

/** The model a task's runs use, of those its session's agents may. */
function ModelRows({
	draft,
	session,
	onChange,
}: {
	readonly draft: Draft;
	readonly session: SessionId;
	readonly onChange: (part: Partial<Draft>) => void;
}) {
	const models = useSessionModels(session, "own");
	if (models.kind === "unavailable") return <ErrorLine text={models.why} />;
	if (models.kind === "failed") return <ErrorLine text={models.error} />;
	return (
		<ModelPicker
			models={models.kind === "ready" ? models.rows : undefined}
			onChange={(model) => onChange({ model })}
			value={draft.model}
			variant="rows"
		/>
	);
}

/** A row with the browser's own date or time field. */
function ClockRow({
	label,
	type,
	value,
	onChange,
}: {
	readonly label: string;
	readonly type: "datetime-local" | "time";
	readonly value: string;
	readonly onChange: (value: string) => void;
}) {
	return (
		<ValueRow
			control={
				<input
					aria-label={label}
					className={styles.clock}
					onChange={(event) => onChange(event.target.value)}
					required
					type={type}
					value={value}
				/>
			}
			label={label}
		/>
	);
}
