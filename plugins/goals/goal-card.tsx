// One goal, live: where it stands and why, what it has used of its limits, its last words, and Pause, Resume, Stop and
// Edit for whoever may steer it. The goal's own page and the pane beside a session both show it.
import { Button, Meter, type MeterSemantic, Notice } from "@earendil-works/elanor-react";
import {
	ConfirmPopover,
	ErrorLine,
	type Held,
	InfoIcon,
	type ThingViewProps,
	useAction,
	useMessages,
	useMessageText,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, type ReactNode, useState } from "react";
import { activeFor, type GoalKind, type GoalView, MAX_STRIKES, unfinished } from "./contract.ts";
import { type GoalDraft, limitsDraft, readGoal } from "./draft.ts";
import { GoalFields } from "./goal-fields.tsx";
import { clockText, reasonText, StatusChip, useNow } from "./goal-status.tsx";
import styles from "./goals.module.css";
import { messages } from "./messages.ts";

/** What the card reads of a goal. */
export const GOAL_READ = ["goal"] as const;

export type HeldGoal = Held<typeof GoalKind.contract, typeof GOAL_READ>;

/** The goal's own page. */
export function GoalScreenView({ held }: ThingViewProps<typeof GoalKind, typeof GOAL_READ>) {
	return (
		<div className={styles.page}>
			<GoalCard held={held} />
		</div>
	);
}

export function GoalCard({ held }: { readonly held: HeldGoal }) {
	const { goal } = held.data;
	const { t } = useMessages(messages);
	const text = useMessageText();
	const reason = reasonText(goal);
	return (
		<article className={styles.card} data-goal={goal.status}>
			<header className={styles.head}>
				<StatusChip status={goal.status} />
				{goal.working && goal.status !== "active" && <span className={styles.faded}>{t("finishing")}</span>}
			</header>
			<p className={styles.objective}>{goal.objective}</p>
			{goal.rubric !== "" && (
				<Words title={t("completeWhen")}>
					<p>{goal.rubric}</p>
				</Words>
			)}
			{reason !== undefined && (
				<Notice.Root semantic={goal.status === "paused" ? "information" : "warning"}>
					<Notice.Icon>{goal.status === "paused" ? <InfoIcon /> : <WarningIcon />}</Notice.Icon>
					<Notice.Title>
						{text(reason)}
						{goal.status === "budget_limited" && ` ${t("raiseFirst")}`}
					</Notice.Title>
				</Notice.Root>
			)}
			<Used goal={goal} />
			{goal.note !== "" && (
				<Words title={t(noteTitle(goal))}>
					<p data-goal-note="">{goal.note}</p>
				</Words>
			)}
			{goal.leftOpen.length > 0 && (
				<Words title={t("leftOpen")}>
					<ul data-goal-left="">
						{[...new Set(goal.leftOpen)].map((step) => (
							<li key={step}>{step}</li>
						))}
					</ul>
				</Words>
			)}
			<Controls held={held} />
		</article>
	);
}

function noteTitle({ status, reason }: GoalView): "evidenceNote" | "blockedNote" | "lastNote" {
	if (status === "complete") return "evidenceNote";
	return status === "blocked" && reason === "agent" ? "blockedNote" : "lastNote";
}

function Words({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	return (
		<section className={styles.words}>
			<h3 className={styles.legend}>{title}</h3>
			{children}
		</section>
	);
}

/** From here on a limit is close. */
const CLOSE = 0.8;

/** What the goal has used, each beside its limit. */
function Used({ goal }: { readonly goal: GoalView }) {
	const { t, locale } = useMessages(messages);
	const now = useNow(goal.activeSince !== null);
	const number = new Intl.NumberFormat(locale);
	const { limits, status, reason, strikes } = goal;
	const active = activeFor(goal, now);
	return (
		<div className={styles.used}>
			<Burn
				label={t("usedTurns")}
				limit={limits.turns}
				out={reason === "turns"}
				show={number.format}
				used={goal.turns}
			/>
			<Burn
				label={t("usedTokens")}
				limit={limits.tokens}
				out={reason === "tokens"}
				show={number.format}
				used={goal.tokens}
			/>
			<Burn
				label={t("usedTime")}
				limit={limits.minutes === null ? null : limits.minutes * 60_000}
				out={reason === "minutes"}
				show={clockText}
				used={active}
			/>
			{(status === "active" || status === "blocked") && strikes > 0 && (
				<Burn
					label={t("strikes")}
					limit={MAX_STRIKES}
					out={strikes >= MAX_STRIKES}
					show={number.format}
					used={strikes}
				/>
			)}
		</div>
	);
}

/** One use: a meter against its limit, or its figure alone where there is none. */
function Burn({
	label,
	used,
	limit,
	out,
	show,
}: {
	readonly label: string;
	readonly used: number;
	readonly limit: number | null;
	/** Whether this one stopped the goal. */
	readonly out: boolean;
	readonly show: (value: number) => string;
}) {
	const { t } = useMessages(messages);
	if (limit === null) {
		return (
			<div className={styles.figure}>
				<span>{label}</span>
				<span className={styles.value}>{show(used)}</span>
			</div>
		);
	}
	const words = t("usedOf", show(used), show(limit));
	let semantic: MeterSemantic = "neutral";
	if (out || used >= limit) semantic = "negative";
	else if (used >= limit * CLOSE) semantic = "warning";
	return (
		<Meter.Root aria-valuetext={words} max={limit} semantic={semantic} value={Math.min(used, limit)}>
			<div className={styles.figure}>
				<Meter.Label>{label}</Meter.Label>
				<span className={styles.value}>{words}</span>
			</div>
			<Meter.Track>
				<Meter.Indicator />
			</Meter.Track>
		</Meter.Root>
	);
}

/** Pause, Resume, Stop and Edit, as far as the goal's status and the reader's access offer them. */
function Controls({ held }: { readonly held: HeldGoal }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [editing, setEditing] = useState(false);
	/** Where the goal stood at the last press: what was refused then says nothing of it once that changed. */
	const [pressedAt, setPressedAt] = useState<string>();
	const steer = held.can.steer;
	const { goal } = held.data;
	if (steer === undefined || !unfinished(goal.status)) return null;
	const standing = JSON.stringify([goal.status, goal.limits]);
	const press = (call: Parameters<typeof action.run>[0]) => {
		setPressedAt(standing);
		return action.run(call);
	};
	if (editing) return <EditForm goal={goal} held={held} onClose={() => setEditing(false)} />;
	return (
		<div className={styles.controls}>
			<div className={styles.buttons}>
				{goal.status === "active" ? (
					<Button data-goal-pause="" onClick={() => press((ctx) => steer.pause(ctx))} pending={action.pending}>
						{t("pause")}
					</Button>
				) : (
					<Button
						data-goal-resume=""
						hierarchy="primary"
						onClick={() => press((ctx) => steer.resume(ctx))}
						pending={action.pending}
					>
						{t("resume")}
					</Button>
				)}
				<ConfirmPopover
					act={t("confirmStop")}
					data={{ "data-goal-confirm": "" }}
					onConfirm={async (ctx) => {
						await steer.stop(ctx);
					}}
					text={t("stopNote")}
					title={t("stopTitle")}
					trigger={
						<Button data-goal-stop="" hierarchy="secondary" semantic="negative">
							{t("stop")}
						</Button>
					}
				/>
				<Button data-goal-edit="" hierarchy="tertiary" onClick={() => setEditing(true)}>
					{t("edit")}
				</Button>
			</div>
			<ErrorLine text={pressedAt === standing ? action.error : undefined} />
		</div>
	);
}

function EditForm({
	goal,
	held,
	onClose,
}: {
	readonly goal: GoalView;
	readonly held: HeldGoal;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [draft, setDraft] = useState<GoalDraft>(() => ({
		objective: goal.objective,
		rubric: goal.rubric,
		limits: limitsDraft(goal.limits),
	}));
	const read = readGoal(draft);
	const steer = held.can.steer;
	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (read.wrong !== undefined || steer === undefined) return;
		const saved = await action.run((ctx) => steer.edit(read.input, ctx));
		if (saved.kind === "done") onClose();
	};
	return (
		<form className={styles.controls} onSubmit={save}>
			<GoalFields disabled={action.pending} draft={draft} onDraft={setDraft} />
			<div className={styles.buttons}>
				<Button
					data-goal-save=""
					disabled={read.wrong !== undefined}
					hierarchy="primary"
					pending={action.pending}
					type="submit"
				>
					{t("save")}
				</Button>
				<Button disabled={action.pending} hierarchy="tertiary" onClick={onClose}>
					{t("cancel")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</form>
	);
}
