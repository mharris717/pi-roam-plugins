// The Plan side pane: the session's plan, live, as a checklist with its progress, or as Markdown to edit. People who may
// message the agent change it and hand it to the agent; everyone else who can read the session sees it.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { type Context, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ConfirmPopover,
	EditIcon,
	ErrorLine,
	NotAvailable,
	useAction,
	useHeld,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import {
	DEFAULT_PLAN,
	PLAN_BYTES_MAX,
	type Plan,
	type PlanChange,
	SessionPlan,
	STEP_STATUSES,
	type StepStatus,
} from "./contract.ts";
import { type PlanDraft, PlanDrafts } from "./draft.ts";
import { linesOf, type StepLine } from "./markdown.ts";
import { messages } from "./messages.ts";
import styles from "./plan.module.css";
import { StatusGlyph } from "./status-glyph.tsx";
import { begun, buildPlanSubmissionPrompt } from "./submission.ts";

const PLAN = ["plan"] as const;
const MAIN = ["main"] as const;
const NO_READ = [] as const;

const STATUS_LABELS = {
	pending: "statusPending",
	in_progress: "statusInProgress",
	completed: "statusCompleted",
} as const satisfies Record<StepStatus, string>;

/** Makes a change to the plan; answers the plan then, `undefined` when it was refused. */
type Change = (change: PlanChange) => Promise<Plan | undefined>;
type Reset = (ctx: Context) => Promise<void>;

export function PlanSidePane({ session }: SidePartProps<undefined>) {
	// Keyed by the session: nothing half done goes along to another session's pane.
	return <SessionPlanPane key={session} session={session} />;
}

function SessionPlanPane({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionPlan, { session }, PLAN);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready": {
			const edit = hold.held.can.edit;
			const change: Change | undefined =
				edit === undefined
					? undefined
					: async (asked) => {
							const made = await action.overlap((ctx) => edit.change(asked, ctx));
							return made.kind === "done" ? made.value : undefined;
						};
			// Its own question says why it was refused.
			const reset: Reset | undefined =
				edit === undefined
					? undefined
					: async (ctx) => void (await edit.change({ kind: "write", markdown: DEFAULT_PLAN }, ctx));
			const { plan } = hold.held.data;
			return <PlanView change={change} error={action.error} plan={plan} reset={reset} session={session} />;
		}
	}
}

/** The plan `plan`: its checklist, or its Markdown while the person has a draft of it. */
function PlanView({
	session,
	plan,
	change,
	reset,
	error,
}: {
	readonly session: SessionId;
	readonly plan: Plan;
	readonly change: Change | undefined;
	readonly reset: Reset | undefined;
	readonly error: string | undefined;
}) {
	const { t } = useMessages(messages);
	const [kept, setDraft] = usePageSlot(PlanDrafts, session);
	const [saving, setSaving] = useState(false);
	const [editing, setEditing] = useState(false);
	// Until something is typed the editor shows the plan itself, as it changes: only words of one's own are a draft.
	const shown = editing ? { markdown: plan.markdown, revision: plan.revision } : null;
	const draft = change === undefined ? null : (kept ?? shown);
	const tooLong = draft !== null && new TextEncoder().encode(draft.markdown).length > PLAN_BYTES_MAX;
	// While this pane saves, the plan it saved may arrive before the answer.
	const conflict = draft !== null && draft.revision !== plan.revision && !saving;
	const done = plan.plan.filter(({ status }) => status === "completed").length;
	const total = plan.plan.length;
	// Nothing left to go on with. A draft may add something.
	const finished = draft === null && total > 0 && done === total;
	const percent = total === 0 ? 0 : Math.round((100 * done) / total);
	/** Saves the draft over revision `revision`; answers the plan's Markdown then, `undefined` when it wasn't saved. */
	const save = async (revision: number) => {
		if (draft === null || change === undefined || tooLong) return undefined;
		setSaving(true);
		const saved = await change({ kind: "write", markdown: draft.markdown, revision });
		// What is typed while the save is out stays, as a draft of the plan it made.
		if (saved !== undefined) {
			setEditing(false);
			setDraft((now) =>
				now === null || now.markdown === draft.markdown ? null : { ...now, revision: saved.revision },
			);
		}
		setSaving(false);
		return saved?.markdown;
	};
	return (
		<div className={styles.pane} data-plan-pane={change === undefined ? "read" : "edit"}>
			<header className={styles.header}>
				<Text className={styles.progress} data-plan-progress={`${done}/${total}`}>
					{total === 0 ? t("empty") : t("progress", done, total, percent)}
				</Text>
				{change === undefined ||
				conflict ||
				tooLong ||
				finished ||
				(draft ?? plan).markdown.trim() === "" ? null : (
					<SubmitPlan
						begun={begun(plan.plan)}
						// A draft is saved first; one that can't be is never sent.
						markdown={async () => (draft === null ? plan.markdown : save(draft.revision))}
						session={session}
					/>
				)}
				{change === undefined || draft !== null ? null : (
					<IconButton
						aria-label={t("editMarkdown")}
						hierarchy="tertiary"
						onClick={() => setEditing(true)}
						title={t("editMarkdown")}
					>
						<EditIcon />
					</IconButton>
				)}
			</header>
			{total === 0 ? null : (
				<div
					aria-label={t("progressLabel")}
					aria-valuemax={100}
					aria-valuemin={0}
					aria-valuenow={percent}
					className={styles.track}
					role="progressbar"
				>
					<div className={styles.fill} style={{ inlineSize: `${percent}%` }} />
				</div>
			)}
			{draft === null ? (
				<>
					<Checklist change={change} markdown={plan.markdown} />
					<ErrorLine text={error} />
					{change === undefined ? null : (
						<>
							{total === 0 ? <Text className={styles.note}>{t("emptyHint")}</Text> : null}
							<AddStep change={change} />
						</>
					)}
					<footer className={styles.footer}>
						<Text className={styles.updated} data-plan-updated={plan.updated?.by}>
							{plan.updated === null
								? null
								: t(plan.updated.by === "agent" ? "updatedByAgent" : "updatedByPerson", plan.updated.at)}
						</Text>
						{reset === undefined || plan.markdown === DEFAULT_PLAN ? null : <ResetPlan onReset={reset} />}
					</footer>
				</>
			) : (
				<MarkdownEditor
					conflict={conflict}
					draft={draft}
					error={tooLong ? t("planFull") : error}
					onChange={(markdown) => {
						setEditing(true);
						const same = markdown === plan.markdown && draft.revision === plan.revision;
						setDraft(same ? null : { ...draft, markdown });
					}}
					onClose={() => {
						setEditing(false);
						setDraft(null);
					}}
					onSave={() => void save(conflict ? plan.revision : draft.revision)}
					saving={saving}
				/>
			)}
		</div>
	);
}

/** Puts the starter plan back, asked first: it replaces everyone's plan. */
function ResetPlan({ onReset }: { readonly onReset: Reset }) {
	const { t } = useMessages(messages);
	return (
		<ConfirmPopover
			act={t("reset")}
			onConfirm={onReset}
			text={t("resetText")}
			title={t("resetTitle")}
			trigger={
				<Button data-plan-reset="" hierarchy="tertiary">
					{t("reset")}
				</Button>
			}
		/>
	);
}

/** The plan in its order: its steps as rows, the text between them as Markdown. */
function Checklist({ markdown, change }: { readonly markdown: string; readonly change: Change | undefined }) {
	const blocks = useMemo(() => blocksOf(markdown), [markdown]);
	const busy = blocks.some(
		(block) => block.kind === "steps" && block.steps.some(({ step }) => step.status === "in_progress"),
	);
	return (
		<div className={styles.plan}>
			{blocks.map((block) =>
				block.kind === "text" ? (
					<div
						className={`${styles.prose} ${block.under === undefined ? "" : styles["note-of-step"]}`}
						key={block.key}
						style={block.under === undefined ? undefined : { marginInlineStart: insetOf(block.under) }}
					>
						<Markdown text={block.under === undefined ? block.text : outdented(block.text)} />
					</div>
				) : (
					<ul className={styles.steps} key={block.key}>
						{block.steps.map((row) => (
							<StepRow busy={busy} change={change} key={row.index} {...row} />
						))}
					</ul>
				),
			)}
		</div>
	);
}

type Row = { readonly step: StepLine; readonly index: number };
type Block =
	/** `under`: the indent of the step whose notes these are. */
	| { readonly kind: "text"; readonly key: string; readonly under?: string | undefined; text: string }
	| { readonly kind: "steps"; readonly key: string; readonly steps: Row[] };

/** `markdown`'s steps, each with its place among them from 1, and the text around them, grouped as they follow. */
function blocksOf(markdown: string): Block[] {
	const blocks: Block[] = [];
	let index = 0;
	for (const line of linesOf(markdown)) {
		const last = blocks.at(-1);
		if (line.kind === "step") {
			index += 1;
			if (last?.kind === "steps") last.steps.push({ step: line, index });
			else blocks.push({ kind: "steps", key: `steps-${index}`, steps: [{ step: line, index }] });
			continue;
		}
		const before = last?.kind === "steps" ? last.steps.at(-1)!.step.indent : last?.under;
		const under = before !== undefined && line.text.search(/\S/) > before.length ? before : undefined;
		if (last?.kind === "text" && (line.text === "" || last.under === under)) last.text += `\n${line.text}`;
		else if (line.text !== "") blocks.push({ kind: "text", key: `text-${blocks.length}`, under, text: line.text });
	}
	return blocks;
}

/** How far a step written with `indent` is set in. */
const insetOf = (indent: string) => `${Math.min(indent.replaceAll("\t", "  ").length, 8) * 0.6}rem`;

/** `text` without the white space all its lines start with, which Markdown would read as code. */
function outdented(text: string): string {
	const lines = text.split("\n");
	const by = Math.min(...lines.filter((line) => line !== "").map((line) => line.search(/\S/)));
	return lines.map((line) => line.slice(by)).join("\n");
}

function StepRow({
	step: { text, status, indent },
	index,
	busy,
	change,
}: Row & {
	/** Whether a step is in progress. */
	readonly busy: boolean;
	readonly change: Change | undefined;
}) {
	const { t } = useMessages(messages);
	const now = t(STATUS_LABELS[status]);
	// While another step is in progress, a pending one goes straight to completed: a press never stops that other step.
	const following =
		status === "pending" && busy
			? "completed"
			: STEP_STATUSES[(STEP_STATUSES.indexOf(status) + 1) % STEP_STATUSES.length]!;
	return (
		<li
			className={styles.step}
			data-plan-step={index}
			data-status={status}
			style={{ paddingInlineStart: insetOf(indent) }}
		>
			{change === undefined ? (
				<span aria-label={now} className={styles.mark} role="img">
					<StatusGlyph status={status} />
				</span>
			) : (
				<button
					aria-label={t("setStatus", text, now, t(STATUS_LABELS[following]))}
					className={styles.mark}
					onClick={() =>
						// By both its place and its text: a step that moved meanwhile is still the one marked.
						void change({
							kind: "patch",
							patches: [{ operation: "update", index, match: text.slice(0, 2_000), status: following }],
						})
					}
					title={now}
					type="button"
				>
					<StatusGlyph status={status} />
				</button>
			)}
			<div className={styles.text}>
				<Markdown text={text} />
			</div>
		</li>
	);
}

function AddStep({ change }: { readonly change: Change }) {
	const { t } = useMessages(messages);
	const [text, setText] = useState("");
	const add = async () => {
		const step = text.trim();
		if (step === "") return;
		// Emptied at once, so the next step can be typed; given back if this one was refused.
		setText("");
		if ((await change({ kind: "patch", patches: [{ operation: "add", step }] })) === undefined) {
			setText((now) => (now === "" ? step : now));
		}
	};
	return (
		<form
			className={styles.add}
			onSubmit={(event) => {
				event.preventDefault();
				void add();
			}}
		>
			<input
				aria-label={t("addStep")}
				className={styles.field}
				maxLength={2_000}
				onChange={(event) => setText(event.target.value)}
				placeholder={t("addStep")}
				value={text}
			/>
			<Button disabled={text.trim() === ""} hierarchy="secondary" type="submit">
				{t("add")}
			</Button>
		</form>
	);
}

/**
 * The plan's Markdown to edit. A plan that changes meanwhile (`conflict`) never touches the draft: the person saves over
 * it knowingly, or lets the draft go.
 */
function MarkdownEditor({
	draft,
	conflict,
	saving,
	error,
	onChange,
	onSave,
	onClose,
}: {
	readonly draft: PlanDraft;
	readonly conflict: boolean;
	readonly saving: boolean;
	readonly error: string | undefined;
	readonly onChange: (markdown: string) => void;
	readonly onSave: () => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<form
			className={styles.editor}
			onSubmit={(event) => {
				event.preventDefault();
				onSave();
			}}
		>
			<textarea
				aria-label={t("markdownLabel")}
				className={`${styles.field} ${styles.source}`}
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
					// Not the browser's own Save page.
					event.preventDefault();
					if (!conflict && !saving) onSave();
				}}
				spellCheck={false}
				value={draft.markdown}
			/>
			{conflict ? (
				<Text className={styles.conflict} data-plan-conflict="" role="status">
					{t("conflict")}
				</Text>
			) : null}
			<ErrorLine text={error} />
			<div className={styles.buttons}>
				<Button hierarchy="secondary" onClick={onClose} type="button">
					{t(conflict ? "conflictDiscard" : "cancel")}
				</Button>
				<Button pending={saving} type="submit">
					{t(conflict ? "conflictOverwrite" : "save")}
				</Button>
			</div>
		</form>
	);
}

type Submission = {
	readonly session: SessionId;
	/** The plan's Markdown to send; `undefined`: nothing is sent. */
	readonly markdown: () => Promise<string | undefined>;
	readonly begun: boolean;
};

/** Hands the plan to the session's main agent, as a message of the person pressing it. */
function SubmitPlan(submission: Submission) {
	const agent = useSessionAgent(submission.session, MAIN);
	const main = agent.kind === "ready" ? agent.held.data.main : null;
	return main === null ? null : <SubmitTo conversation={main} {...submission} />;
}

function SubmitTo({ session, conversation, markdown, begun }: Submission & { readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(send);
	if (send === undefined) return null;
	const submit = async () => {
		const plan = await markdown();
		if (plan === undefined || plan === "") return;
		await action.run((ctx) =>
			send.submit(
				{ parts: [buildPlanSubmissionPrompt(plan)], whenBusy: "followUp", to: "agent", requestId: uuidv7() },
				ctx,
			),
		);
	};
	return (
		<>
			<ErrorLine text={action.error} />
			<Button data-plan-submit="" hierarchy="secondary" onClick={() => void submit()} pending={action.pending}>
				{t(begun ? "continuePlan" : "submitPlan")}
			</Button>
		</>
	);
}
