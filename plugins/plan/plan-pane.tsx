// The Plan side pane: the session's plan, live, as a checklist with its progress, or as Markdown to edit. People who may
// message the agent change it and hand it to the agent; everyone else who can read the session sees it.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { EditIcon, ErrorLine, NotAvailable, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { DEFAULT_PLAN, type Plan, type PlanChange, SessionPlan, STEP_STATUSES, type StepStatus } from "./contract.ts";
import { headingOf, linesOf, type StepLine } from "./markdown.ts";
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

/** Makes a change to the plan; answers whether it was made. */
type Change = (change: PlanChange) => Promise<boolean>;

export function PlanSidePane({ session }: SidePartProps<undefined>) {
	// Keyed by the session: no draft goes along to another session's pane.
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
					: async (asked) => (await action.overlap((ctx) => edit.change(asked, ctx))).kind === "done";
			return (
				<PlanView
					change={change}
					error={action.error}
					plan={hold.held.data.plan}
					submit={change === undefined ? null : <SubmitPlan plan={hold.held.data.plan} session={session} />}
				/>
			);
		}
	}
}

/** The plan `plan`: its checklist, or its Markdown while a person edits it. */
export function PlanView({
	plan,
	change,
	error,
	submit,
}: {
	readonly plan: Plan;
	readonly change: Change | undefined;
	readonly error: string | undefined;
	readonly submit: ReactNode;
}) {
	const { t } = useMessages(messages);
	const [editing, setEditing] = useState(false);
	const done = plan.plan.filter(({ status }) => status === "completed").length;
	const total = plan.plan.length;
	const percent = total === 0 ? 0 : Math.round((100 * done) / total);
	return (
		<div className={styles.pane} data-plan-pane={change === undefined ? "read" : "edit"}>
			<header className={styles.header}>
				<Text className={styles.progress} data-plan-progress={`${done}/${total}`}>
					{total === 0 ? t("empty") : t("progress", done, total, percent)}
				</Text>
				{editing ? null : submit}
				{change === undefined || editing ? null : (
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
			{editing && change !== undefined ? (
				<MarkdownEditor change={change} error={error} onClose={() => setEditing(false)} plan={plan} />
			) : (
				<>
					<Checklist change={change} markdown={plan.markdown} />
					<ErrorLine text={error} />
					{change === undefined ? null : (
						<>
							{total === 0 ? <Text className={styles.note}>{t("emptyHint")}</Text> : null}
							<AddStep change={change} />
						</>
					)}
				</>
			)}
		</div>
	);
}

/** The plan in its order: its steps as rows, the text between them as Markdown. */
function Checklist({ markdown, change }: { readonly markdown: string; readonly change: Change | undefined }) {
	const blocks = useMemo(() => blocksOf(markdown), [markdown]);
	return (
		<div className={styles.plan}>
			{blocks.map((block) =>
				block.kind === "text" ? (
					<div className={styles.prose} key={block.key}>
						<Markdown text={block.text} />
					</div>
				) : (
					<ul className={styles.steps} key={block.key}>
						{block.steps.map((row) => (
							<StepRow change={change} key={row.index} {...row} />
						))}
					</ul>
				),
			)}
		</div>
	);
}

type Row = { readonly step: StepLine; readonly index: number };
type Block =
	| { readonly kind: "text"; readonly key: string; text: string }
	| { readonly kind: "steps"; readonly key: string; readonly steps: Row[] };

/** `markdown`'s steps, each with its place among them from 1, and the text around them, grouped as they follow. */
function blocksOf(markdown: string): Block[] {
	const blocks: Block[] = [];
	let index = 0;
	const lines = linesOf(markdown);
	// The pane's tab says the heading of a plan nobody named.
	if (headingOf(lines) === DEFAULT_PLAN.trimEnd()) lines.splice(0, lines.findIndex(({ text }) => text !== "") + 1);
	for (const line of lines) {
		const last = blocks.at(-1);
		if (line.kind === "step") {
			index += 1;
			if (last?.kind === "steps") last.steps.push({ step: line, index });
			else blocks.push({ kind: "steps", key: `steps-${index}`, steps: [{ step: line, index }] });
		} else if (last?.kind === "text") last.text += `\n${line.text}`;
		else if (line.text !== "") blocks.push({ kind: "text", key: `text-${index}`, text: line.text });
	}
	return blocks;
}

function StepRow({ step: { text, status, indent }, index, change }: Row & { readonly change: Change | undefined }) {
	const { t } = useMessages(messages);
	const now = t(STATUS_LABELS[status]);
	const following = STEP_STATUSES[(STEP_STATUSES.indexOf(status) + 1) % STEP_STATUSES.length]!;
	return (
		<li
			className={styles.step}
			data-plan-step={index}
			data-status={status}
			style={{ paddingInlineStart: `${Math.min(indent.replaceAll("\t", "  ").length, 8) * 0.6}rem` }}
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
		if (!(await change({ kind: "patch", patches: [{ operation: "add", step }] }))) {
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
 * The plan's Markdown to edit, from the revision it was opened at. A plan that changes meanwhile never touches the
 * draft: the person saves over it knowingly, or lets the draft go.
 */
function MarkdownEditor({
	plan,
	change,
	error,
	onClose,
}: {
	readonly plan: Plan;
	readonly change: Change;
	readonly error: string | undefined;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [from] = useState(plan);
	const [draft, setDraft] = useState(plan.markdown);
	const [saving, setSaving] = useState(false);
	const conflict = plan.revision !== from.revision && !saving;
	const save = async (revision: number) => {
		setSaving(true);
		const saved = await change({ kind: "write", markdown: draft, revision });
		setSaving(false);
		if (saved) onClose();
	};
	return (
		<form
			className={styles.editor}
			onSubmit={(event) => {
				event.preventDefault();
				void save(from.revision);
			}}
		>
			<textarea
				aria-label={t("markdownLabel")}
				className={`${styles.field} ${styles.source}`}
				onChange={(event) => setDraft(event.target.value)}
				spellCheck={false}
				value={draft}
			/>
			{conflict ? (
				<Text className={styles.conflict} data-plan-conflict="" role="status">
					{t("conflict")}
				</Text>
			) : (
				<ErrorLine text={error} />
			)}
			<div className={styles.buttons}>
				{conflict ? (
					<Fragment key="conflict">
						<Button hierarchy="secondary" onClick={onClose} type="button">
							{t("conflictDiscard")}
						</Button>
						<Button onClick={() => void save(plan.revision)} type="button">
							{t("conflictOverwrite")}
						</Button>
					</Fragment>
				) : (
					<Fragment key="edit">
						<Button hierarchy="secondary" onClick={onClose} type="button">
							{t("cancel")}
						</Button>
						<Button pending={saving} type="submit">
							{t("save")}
						</Button>
					</Fragment>
				)}
			</div>
		</form>
	);
}

/** Hands the plan to the session's main agent, as a message of the person pressing it. */
function SubmitPlan({ session, plan }: { readonly session: SessionId; readonly plan: Plan }) {
	const agent = useSessionAgent(session, MAIN);
	const main = agent.kind === "ready" ? agent.held.data.main : null;
	return main === null ? null : <SubmitTo conversation={main} plan={plan} session={session} />;
}

function SubmitTo({
	session,
	conversation,
	plan,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly plan: Plan;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(send);
	const text = buildPlanSubmissionPrompt(plan);
	if (send === undefined || text === undefined) return null;
	return (
		<>
			<ErrorLine text={action.error} />
			<Button
				data-plan-submit=""
				hierarchy="secondary"
				onClick={() =>
					void action.run((ctx) =>
						send.submit({ parts: [text], whenBusy: "followUp", to: "agent", requestId: uuidv7() }, ctx),
					)
				}
				pending={action.pending}
			>
				{t(begun(plan.plan) ? "continuePlan" : "submitPlan")}
			</Button>
		</>
	);
}
