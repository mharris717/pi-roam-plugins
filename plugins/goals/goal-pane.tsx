// The Goal pane beside a session, and the chip under its composer that says how the goal stands and opens the pane.
import { Button, Chip, EmptyState } from "@earendil-works/elanor-react";
import { idOf, mayMake, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	type Command,
	ErrorLine,
	NotAvailable,
	useAction,
	useCommand,
	useMakeIn,
	useMessages,
	useMessageText,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type SideCommandsProps,
	type SidePartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type FormEvent, type ReactNode, useState } from "react";
import { type GoalId, GoalKind, unfinished } from "./contract.ts";
import { GoalPane } from "./contract.web.ts";
import { goalName, NEW_GOAL, readGoal } from "./draft.ts";
import { GOAL_READ, GoalCard } from "./goal-card.tsx";
import { GoalFields } from "./goal-fields.tsx";
import { statusText } from "./goal-status.tsx";
import styles from "./goals.module.css";
import { GoalsIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";

export const OpenGoal: Command = {
	id: goalsPlugin.id("open-pane"),
	title: messages.message("commandOpenPane"),
	icon: GoalsIcon,
};

/** The pane's command, while a session with a side area is shown. */
export function GoalPaneCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(OpenGoal, () => open());
	return null;
}

/**
 * The session's goal: its newest, as a session has one unfinished goal at a time and a new one needs the last one
 * finished. Rows come in the order of their keys, which start with the time they were made.
 */
function useSessionGoal(session: SessionId) {
	const goals = useThings(session, { kind: GoalKind, from: "here" });
	const newest = goals.kind === "ready" ? goals.rows.at(-1) : undefined;
	const goal: GoalId | undefined = newest === undefined ? undefined : idOf(GoalKind, newest);
	return { goals, goal, hold: useThing(GoalKind, session, goal, GOAL_READ) };
}

export function GoalPaneView({ session }: SidePartProps<undefined>) {
	// Keyed by the session: a half-written goal never follows the reader into another one.
	return (
		<div className={styles.pane} data-goal-pane="">
			<SessionGoal key={session} session={session} />
		</div>
	);
}

function SessionGoal({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { goals, goal, hold } = useSessionGoal(session);
	const [writing, setWriting] = useState(false);
	const state = goals.kind === "ready" && goal !== undefined ? hold : goals;
	switch (state.kind) {
		case "loading":
			return <p className={styles.faded}>{t("loading")}</p>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={state.error} />;
		case "ready":
			break;
	}
	if (hold.kind !== "ready" || goal === undefined) return <NoGoal session={session} />;
	if (unfinished(hold.held.data.goal.status)) return <GoalCard held={hold.held} key={goal} />;
	if (writing) return <NewGoal onClose={() => setWriting(false)} session={session} />;
	return (
		<>
			<GoalCard held={hold.held} key={goal} />
			<MayMake session={session}>
				<Button className={styles.next} data-goal-new="" hierarchy="primary" onClick={() => setWriting(true)}>
					{t("newGoal")}
				</Button>
			</MayMake>
		</>
	);
}

const MAKES = ["makes"] as const;

/** `children` for whoever may set a goal here, `otherwise` for anyone else. */
function MayMake({
	session,
	children,
	otherwise = null,
}: {
	readonly session: SessionId;
	readonly children: ReactNode;
	readonly otherwise?: ReactNode;
}) {
	const hold = useWorkspace(session, MAKES);
	if (hold.kind !== "ready") return null;
	return mayMake(hold.held.data.makes, GoalKind) ? children : otherwise;
}

function NoGoal({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	return (
		<>
			<EmptyState.Root>
				<EmptyState.Illustration>
					<GoalsIcon size={48} />
				</EmptyState.Illustration>
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Title level={2}>{t("none")}</EmptyState.Title>
						<p>{t("noneNote")}</p>
					</EmptyState.Copy>
				</EmptyState.Body>
			</EmptyState.Root>
			<MayMake otherwise={<p className={styles.faded}>{t("noneReadOnly")}</p>} session={session}>
				<NewGoal session={session} />
			</MayMake>
		</>
	);
}

/** The form that sets the session's goal; made, the goal takes its place. */
function NewGoal({ session, onClose }: { readonly session: SessionId; readonly onClose?: () => void }) {
	const { t } = useMessages(messages);
	const makeIn = useMakeIn();
	const action = useAction();
	const [draft, setDraft] = useState(NEW_GOAL);
	const read = readGoal(draft);
	const make = async (event: FormEvent) => {
		event.preventDefault();
		if (read.wrong !== undefined) return;
		const name = goalName(draft.objective);
		const made = await action.run((ctx) => makeIn(session, GoalKind, { name, input: read.input }, ctx));
		if (made.kind === "done") onClose?.();
	};
	return (
		<form className={styles.form} data-goal-form="" onSubmit={make}>
			<GoalFields disabled={action.pending} draft={draft} onDraft={setDraft} />
			<div className={styles.buttons}>
				<Button
					data-goal-start=""
					disabled={read.wrong !== undefined}
					hierarchy="primary"
					pending={action.pending}
					type="submit"
				>
					{t("startGoal")}
				</Button>
				{onClose !== undefined && (
					<Button disabled={action.pending} hierarchy="tertiary" onClick={onClose}>
						{t("cancel")}
					</Button>
				)}
			</div>
			<ErrorLine text={action.error} />
		</form>
	);
}

/** Under a session's composer: how its unfinished goal stands, a press opening the pane; nothing without one. */
export function GoalChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <SessionGoalChip session={where.session} />;
}

function SessionGoalChip({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const side = useSessionSide();
	const { hold } = useSessionGoal(session);
	if (hold.kind !== "ready" || side === undefined) return null;
	const { goal } = hold.held.data;
	if (!unfinished(goal.status)) return null;
	const { turns } = goal.limits;
	const words =
		goal.status === "active" ? t("turnOf", goal.turns, turns ?? 0) : t("chipStatus", text(statusText(goal.status)));
	return (
		<Chip.Root
			className={styles.chip}
			data-goal-chip={goal.status}
			density="compact"
			render={<button onClick={() => side.open(GoalPane)} title={goal.objective} type="button" />}
			semantic={goal.status === "blocked" ? "negative" : goal.status === "budget_limited" ? "warning" : "neutral"}
		>
			<Chip.Icon>
				<GoalsIcon size={16} />
			</Chip.Icon>
			<Chip.Label>{words}</Chip.Label>
		</Chip.Root>
	);
}
