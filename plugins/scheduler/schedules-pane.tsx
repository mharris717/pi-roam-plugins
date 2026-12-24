// The Schedules pane beside a session's transcript: the tasks that send to it, those of the places above it too, each a
// link to its screen, and a form making one here.

import { Button } from "@earendil-works/elanor-react";
import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	RowList,
	RowNote,
	useAction,
	useHeldEach,
	useLinks,
	useMakeIn,
	useMessages,
	useThings,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import { TaskKind } from "./contract.ts";
import { newDraft } from "./draft.ts";
import { messages } from "./messages.ts";
import styles from "./scheduler.module.css";
import { TaskFields, useReading, useSessions } from "./task-fields.tsx";
import { nextText, scheduleText, stateText } from "./words.ts";

const TASK = ["task"] as const;
const MAKES = ["makes"] as const;
const NO_ROWS = [] as const;

/** The pane (see the file's head). */
export function SchedulesPane({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [making, setMaking] = useState(false);
	const place = useWorkspace(session, MAKES);
	const list = useThings(session, LISTED);
	const rows = list.kind === "ready" ? list.rows : NO_ROWS;
	const params = useMemo(
		() => rows.flatMap((row) => idOf(TaskKind, row) ?? []).map((thing) => ({ workspace: session, thing })),
		[rows, session],
	);
	const holds = useHeldEach(TaskKind.contract, params, TASK);
	if (list.kind === "loading") return <Pane note={t("loading")} />;
	if (list.kind === "failed") return <Pane note={list.error} />;
	if (list.kind === "unavailable") return <Pane note={list.why ?? t("noAccess")} />;
	const tasks = params.flatMap(({ thing }, index) => {
		const hold = holds[index];
		const row = rows.find((candidate) => candidate.thing === thing);
		const task = hold?.kind === "ready" ? hold.held.data.task : null;
		return task === null || row === undefined || task.session !== session ? [] : [{ thing, name: row.name, task }];
	});
	const mayMake = place.kind === "ready" && place.held.data.makes.includes(TaskKind.name);
	return (
		<div className={styles.pane} data-scheduler-pane="">
			{tasks.length === 0 ? (
				holds.some(({ kind }) => kind === "loading") ? (
					<RowNote>{t("loading")}</RowNote>
				) : (
					<RowNote data={{ "data-scheduler-pane-none": "" }}>{t("paneNone")}</RowNote>
				)
			) : (
				<RowList>
					{tasks.map(({ thing, name, task }) => (
						<ValueRow
							data={{ "data-scheduler-pane-task": thing }}
							description={`${scheduleText(task, t)} · ${task.nextAt === null ? stateText(task, t) : nextText(task, t)}`}
							href={links.href({ workspace: session, thing, kind: "thing" })}
							key={thing}
							label={name}
						/>
					))}
				</RowList>
			)}
			{making ? (
				<MakeHere onDone={() => setMaking(false)} session={session} />
			) : mayMake ? (
				<div className={styles.buttons}>
					<Button data-scheduler-pane-new="" hierarchy="secondary" onClick={() => setMaking(true)}>
						{t("paneNew")}
					</Button>
				</div>
			) : null}
		</div>
	);
}

const LISTED = { kind: TaskKind } as const;

function Pane({ note }: { readonly note: string }) {
	return (
		<div className={styles.pane} data-scheduler-pane="">
			<RowNote>{note}</RowNote>
		</div>
	);
}

/** A new task for the session, made in it. */
function MakeHere({ session, onDone }: { readonly session: SessionId; readonly onDone: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const makeIn = useMakeIn();
	const [name, setName] = useState("");
	const [draft, setDraft] = useState(() => newDraft(session));
	const sessions = useSessions(session);
	const reading = useReading(draft, sessions);
	const make = async () => {
		if (reading.kind !== "ready") return;
		const { input } = reading;
		const made = await action.run((ctx) =>
			makeIn(session, TaskKind, { name: name.trim() === "" ? t("kindTitle") : name.trim(), input }, ctx),
		);
		if (made.kind === "done") onDone();
	};
	return (
		<>
			<RowList>
				<InputRow
					data={{ "data-scheduler-name": "" }}
					label={t("paneName")}
					onChange={setName}
					placeholder={t("kindTitle")}
					value={name}
				/>
			</RowList>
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
				<Button
					data-scheduler-pane-make=""
					disabled={reading.kind !== "ready"}
					onClick={make}
					pending={action.pending}
				>
					{t("make")}
				</Button>
				<Button disabled={action.pending} hierarchy="secondary" onClick={onDone}>
					{t("cancel")}
				</Button>
			</div>
		</>
	);
}
