// The notes' view: how the last Dream went or how the one under way is getting on, what the index covers, and a search
// of the notes as agents get it.

import { Button, Heading, Search, Text } from "@earendil-works/elanor-react";
import {
	ConfirmPopover,
	ErrorLine,
	RowList,
	RowNote,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import type { Cause, DreamResult, DreamStatus, NotesKind, Passage, Phase } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./notes-view.module.css";

export const VIEW_READ = ["status"] as const;

type Props = ThingViewProps<typeof NotesKind, typeof VIEW_READ>;

const PHASES = ["orient", "signal", "consolidate", "prune"] as const satisfies readonly Phase[];
const PHASE_WORDS = {
	orient: "phaseOrient",
	signal: "phaseSignal",
	consolidate: "phaseConsolidate",
	prune: "phasePrune",
} as const satisfies Record<Phase, string>;
const CAUSE_WORDS = {
	quiet: "causeQuiet",
	noFolder: "causeNoFolder",
	noAccess: "causeNoAccess",
	noModel: "causeNoModel",
	modelFailed: "causeModelFailed",
	timedOut: "causeTimedOut",
	badAnswer: "causeBadAnswer",
	interrupted: "causeInterrupted",
	stopped: "causeStopped",
	failed: "causeFailed",
} as const satisfies Record<Cause, string>;

export function NotesScreen({ held }: Props) {
	const { status } = held.data;
	return (
		<div className={styles.page} data-dream-view={status.running === null ? "idle" : status.running.phase}>
			<Dreams held={held} status={status} />
			<Index held={held} status={status} />
			<Recall held={held} />
		</div>
	);
}

function Dreams({ held, status }: { readonly held: Props["held"]; readonly status: DreamStatus }) {
	const { t } = useMessages(messages);
	const run = held.can.run;
	const action = useAction(held);
	const { running, last } = status;
	/** The notes the last undo here left as they are. */
	const [kept, setKept] = useState<readonly string[]>([]);
	return (
		<section className={styles.section}>
			<div className={styles.head}>
				<Heading level={2} size={4}>
					{t("dreamsHeading")}
				</Heading>
				{run !== undefined && running === null && (
					<div className={styles.actions}>
						{status.undoAt !== 0 && (
							<ConfirmPopover
								act={t("undo")}
								data={{ "data-dream-undo-ask": "" }}
								onConfirm={async (ctx) => setKept((await run.undo({}, ctx)).kept)}
								text={t("undoText")}
								title={t("undoTitle")}
								trigger={
									<Button data-dream-undo="" hierarchy="secondary">
										{t("undo")}
									</Button>
								}
							/>
						)}
						<Button
							data-dream-now=""
							disabled={status.index.error !== null}
							hierarchy="primary"
							onClick={() => void action.run((ctx) => run.dream({}, ctx))}
							pending={action.pending}
						>
							{t("dreamNow")}
						</Button>
					</div>
				)}
				{run !== undefined && running !== null && (
					<Button
						data-dream-stop=""
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => run.stop(ctx))}
						pending={action.pending}
					>
						{t("stop")}
					</Button>
				)}
			</div>
			<ErrorLine text={action.error} />
			{running !== null && <Progress opens={run !== undefined} running={running} />}
			{running === null && last === null && (
				<div data-dream-last="none">
					<Text className={styles.state}>{t("idle")}</Text>
					{run !== undefined && <RowNote>{t(status.nextDreamAt === 0 ? "idleNote" : "idleNightly")}</RowNote>}
				</div>
			)}
			{running === null && last !== null && <Last last={last} kept={kept} opens={run !== undefined} />}
			<RowList>
				{running === null && last !== null && last.undone !== true && <LastRows last={last} />}
				{/* A finished Dream's own line says when. */}
				{(running !== null || last?.outcome !== "done") && (
					<ValueRow
						label={t("lastDream")}
						value={status.lastDreamAt === 0 ? t("never") : t("when", status.lastDreamAt)}
					/>
				)}
				<ValueRow
					label={t("nextDream")}
					value={status.nextDreamAt === 0 ? t("off") : t("when", status.nextDreamAt)}
				/>
			</RowList>
		</section>
	);
}

/** `opens`: its session is offered, which who can't Dream can't see. */
function Progress({
	running,
	opens,
}: {
	readonly running: NonNullable<DreamStatus["running"]>;
	readonly opens: boolean;
}) {
	const { t } = useMessages(messages);
	const now = PHASES.indexOf(running.phase);
	return (
		<div aria-live="polite" className={styles.progress} data-dream-progress={running.phase}>
			<ol className={styles.phases}>
				{PHASES.map((phase, at) => (
					<li
						aria-current={at === now ? "step" : undefined}
						data-state={at < now ? "done" : at === now ? "now" : "next"}
						key={phase}
					>
						{t(PHASE_WORDS[phase])}
					</li>
				))}
			</ol>
			{opens && running.session !== null && <SessionLink session={running.session} />}
		</div>
	);
}

/** A link to the Dream session: private, so only the person it ran for gets in. */
function SessionLink({ session }: { readonly session: NonNullable<DreamResult["session"]> }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	return (
		<a className={styles.link} data-dream-session="" href={links.href({ kind: "workspace", workspace: session })}>
			{t("openSession")}
		</a>
	);
}

/**
 * How the last Dream ended. `opens`: the session of a failed one is offered (who can't Dream can't see it). `kept`: the
 * notes its undo just left as they are.
 */
function Last({
	last,
	opens,
	kept,
}: {
	readonly last: DreamResult;
	readonly opens: boolean;
	readonly kept: readonly string[];
}) {
	const { t } = useMessages(messages);
	if (last.undone === true) {
		return (
			<div data-dream-last="undone">
				<Text className={styles.state}>{t("undone", last.endedAt)}</Text>
				{kept.length > 0 && <RowNote>{t("kept", kept.join(", "))}</RowNote>}
			</div>
		);
	}
	const stopped = last.cause === "stopped";
	return (
		<div data-dream-last={last.cause ?? last.outcome}>
			<Text className={last.outcome === "failed" && !stopped ? `${styles.state} ${styles.failed}` : styles.state}>
				{t(stopped ? "stoppedAt" : last.outcome, last.endedAt)}
			</Text>
			{last.cause !== null && (
				<RowNote>
					{t(CAUSE_WORDS[last.cause])}
					{last.detail !== "" && ` ${last.detail}`}
				</RowNote>
			)}
			{/* A finished Dream's session is archived; one that failed stays, to see why. */}
			{opens && last.outcome === "failed" && last.session !== null && <SessionLink session={last.session} />}
		</div>
	);
}

function LastRows({ last }: { readonly last: DreamResult }) {
	const { t } = useMessages(messages);
	return (
		<>
			<ValueRow label={t("startedBy")} value={t(last.trigger === "manual" ? "byHand" : "byNight")} />
			{last.sessions > 0 && <ValueRow label={t("sessionsRead")} value={t("count", last.sessions)} />}
			{last.waiting > 0 && <ValueRow label={t("sessionsWaiting")} value={t("count", last.waiting)} />}
			{last.written.length > 0 && <Paths label={t("notesWritten")} paths={last.written} />}
			{last.pruned.length > 0 && <Paths label={t("notesPruned")} paths={last.pruned} />}
			{last.refused.length > 0 && <Paths label={t("refusedHeading")} paths={last.refused} />}
		</>
	);
}

function Paths({ label, paths }: { readonly label: ReactNode; readonly paths: readonly string[] }) {
	return (
		<ValueRow
			description={
				<span className={styles.paths}>
					{paths.map((path) => (
						<span key={path}>{path}</span>
					))}
				</span>
			}
			label={label}
			value={paths.length}
		/>
	);
}

function Index({ held, status: { index, running } }: { readonly held: Props["held"]; readonly status: DreamStatus }) {
	const { t } = useMessages(messages);
	const run = held.can.run;
	const action = useAction(held);
	return (
		<section className={styles.section} data-dream-index={index.files}>
			<div className={styles.head}>
				<Heading level={2} size={4}>
					{t("indexHeading")}
				</Heading>
				{run !== undefined && (
					<Button
						data-dream-rebuild=""
						disabled={running !== null}
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => run.rebuild(ctx))}
						pending={action.pending}
					>
						{t("rebuild")}
					</Button>
				)}
			</div>
			{/* The folder's own error says what a refused rebuild would. */}
			<ErrorLine text={index.error === null ? action.error : t("folderUnreadable", index.error)} />
			<RowList>
				<ValueRow label={t("indexedNotes")} value={t("count", index.files)} />
				<ValueRow label={t("indexedPassages")} value={t("count", index.chunks)} />
				<ValueRow label={t("indexedSize")} value={t("size", index.bytes)} />
				{index.skipped > 0 && (
					<ValueRow
						description={t("skippedFilesNote")}
						label={t("skippedFiles")}
						value={t("count", index.skipped)}
					/>
				)}
				<ValueRow label={t("checkedAt")} value={index.checkedAt === 0 ? t("never") : t("when", index.checkedAt)} />
			</RowList>
		</section>
	);
}

function Recall({ held }: { readonly held: Props["held"] }) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const action = useAction(held);
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<readonly Passage[]>();
	if (read === undefined) return null;
	const search = async () => {
		if (query.trim() === "") return;
		const found = await action.run((ctx) => read.query({ query }, ctx));
		if (found.kind === "done") setResults(found.value.results);
	};
	return (
		<section className={styles.section}>
			<Heading level={2} size={4}>
				{t("searchHeading")}
			</Heading>
			<form
				className={styles.search}
				onSubmit={(event) => {
					event.preventDefault();
					void search();
				}}
			>
				<Search
					aria-label={t("searchHeading")}
					data-dream-search=""
					maxLength={1_000}
					onValueChange={setQuery}
					placeholder={t("searchPlaceholder")}
					rootClassName={styles.field}
					value={query}
				/>
				<Button hierarchy="secondary" pending={action.pending} type="submit">
					{t("searchLabel")}
				</Button>
			</form>
			<ErrorLine text={action.error} />
			{results?.length === 0 && <RowNote>{t("noResults")}</RowNote>}
			{results !== undefined && results.length > 0 && (
				<ol className={styles.results} data-dream-results={results.length}>
					{results.map(({ chunkId, path, startLine, endLine, text }) => (
						<li key={chunkId}>
							<cite className={styles.cite}>{t("lines", path, startLine, endLine)}</cite>
							<pre className={styles.passage}>{text}</pre>
						</li>
					))}
				</ol>
			)}
		</section>
	);
}
