// The runs of a repository: the one under way with its progress, and the history.

import { Button, Chip, Meter } from "@earendil-works/elanor-react";
import { ErrorLine, RowHeading, RowList, useAction, useMessages, ValueRow } from "@earendil-works/pi-roam/v1/web";
import type { Progress, Run, RunKind, RunOutcome } from "./contract.ts";
import { formatBytes, formatDuration, formatTime } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./restic.module.css";
import type { HeldRepository } from "./view-types.ts";

const OUTCOME = {
	running: ["outcomeRunning", "neutral"],
	succeeded: ["outcomeSucceeded", "positive"],
	warning: ["outcomeWarning", "warning"],
	failed: ["outcomeFailed", "negative"],
	skipped: ["outcomeSkipped", "warning"],
	cancelled: ["outcomeCancelled", "neutral"],
	interrupted: ["outcomeInterrupted", "warning"],
} as const satisfies Record<RunOutcome, readonly [string, string]>;

export const KIND = {
	backup: "kindBackup",
	check: "kindCheck",
	forget: "kindForget",
	restore: "kindRestore",
	drill: "kindDrill",
	unlock: "kindUnlock",
} as const satisfies Record<RunKind, string>;

const CAUSE = { person: "causePerson", agent: "causeAgent", schedule: "causeSchedule" } as const;

const PHASE = {
	waiting: "phaseWaiting",
	listing: "phaseListing",
	working: "phaseWorking",
	verifying: "phaseVerifying",
} as const satisfies Record<Progress["phase"], string>;

/** The run under way, on every tab. */
export function ProgressCard({ held, progress }: { readonly held: HeldRepository; readonly progress: Progress }) {
	const { t } = useMessages(messages);
	const run = held.can.run;
	const action = useAction(held);
	const { kind, phase, percent, files, totalFiles, bytes, totalBytes, secondsLeft, current } = progress;
	const facts = [
		totalFiles > 0 ? t("progressFiles", files, totalFiles) : "",
		totalBytes > 0 ? t("progressBytes", formatBytes(bytes), formatBytes(totalBytes)) : "",
		secondsLeft === null || secondsLeft === 0 ? "" : t("progressLeft", formatDuration(secondsLeft)),
	].filter(Boolean);
	return (
		<section className={styles.card} data-restic-progress={kind}>
			<div className={styles.bar}>
				<output className={styles.grow}>
					<strong>{t(KIND[kind])}</strong> <span className={styles.muted}>{t(PHASE[phase])}</span>
				</output>
				{run === undefined ? null : (
					<Button
						data-restic-cancel=""
						hierarchy="secondary"
						onClick={() => action.run((ctx) => run.cancelRun({}, ctx))}
						pending={action.pending}
					>
						{t("cancel")}
					</Button>
				)}
			</div>
			{percent === null ? null : (
				<Meter.Root aria-label={t(KIND[kind])} value={percent}>
					<Meter.Track>
						<Meter.Indicator />
					</Meter.Track>
				</Meter.Root>
			)}
			{facts.length === 0 ? null : <span className={styles.muted}>{facts.join(" · ")}</span>}
			{current === "" ? null : <span className={styles.current}>{current}</span>}
			<ErrorLine text={action.error} />
		</section>
	);
}

export function ActivityTab({ held }: { readonly held: HeldRepository }) {
	const { t } = useMessages(messages);
	const { next, runs } = held.data;
	const due = (["backup", "forget", "check"] as const).flatMap((kind) => {
		const at = next[kind];
		return at === null ? [] : [{ kind, at }];
	});
	return (
		<>
			<section className={styles.group}>
				<RowHeading>{t("nextHeading")}</RowHeading>
				{due.length === 0 ? (
					<p className={styles.muted}>{t("nextNone")}</p>
				) : (
					<RowList>
						{due.map(({ kind, at }) => (
							<ValueRow
								data={{ "data-restic-next": kind }}
								key={kind}
								label={t(KIND[kind])}
								value={formatTime(at)}
							/>
						))}
					</RowList>
				)}
			</section>
			<h3 className={styles.heading}>{t("historyHeading")}</h3>
			<RunList empty={t("noRuns")} runs={runs} />
		</>
	);
}

export function RunList({ runs, empty }: { readonly runs: readonly Run[]; readonly empty: string }) {
	return runs.length === 0 ? (
		<p className={styles.muted}>{empty}</p>
	) : (
		runs.map((run) => <RunCard key={run.id} run={run} />)
	);
}

function RunCard({ run }: { readonly run: Run }) {
	const { t } = useMessages(messages);
	const [label, look] = OUTCOME[run.outcome];
	const facts = useFacts(run);
	const seconds = run.finishedAt === null ? 0 : (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1_000;
	return (
		<article className={styles.card} data-restic-run={run.kind} data-restic-outcome={run.outcome}>
			<div className={styles.bar}>
				<strong className={styles.grow}>{t(KIND[run.kind])}</strong>
				<Chip.Root semantic={look}>
					<Chip.Label>{t(label)}</Chip.Label>
				</Chip.Root>
			</div>
			<span className={styles.muted}>
				{[formatTime(run.startedAt), t(CAUSE[run.cause]), run.finishedAt === null ? "" : formatDuration(seconds)]
					.filter(Boolean)
					.join(" · ")}
				{run.snapshot === "" ? null : (
					<>
						{" · "}
						<code>{run.snapshot.slice(0, 8)}</code>
					</>
				)}
			</span>
			{facts === "" ? null : <span className={styles.facts}>{facts}</span>}
			{run.problem === "" ? null : (
				<span className={run.outcome === "failed" ? styles.problem : styles.muted}>{run.problem}</span>
			)}
			{run.fingerprint === "" ? null : (
				<span className={styles.muted} title={run.fingerprint}>
					{t("drillFingerprint", run.fingerprint.slice(0, 16))}
				</span>
			)}
		</article>
	);
}

/** What `run` came to, in a line. */
function useFacts(run: Run): string {
	const { t } = useMessages(messages);
	switch (run.kind) {
		case "backup":
			return run.files === 0
				? ""
				: t("backupFacts", run.files, formatBytes(run.bytes), run.changed, formatBytes(run.stored));
		case "forget":
			return run.outcome === "succeeded" ? t("forgetFacts", run.removed, formatBytes(run.stored)) : "";
		case "restore":
			return [
				`${run.path} → ${run.target}`,
				run.files === 0 ? "" : t("restoreFacts", run.files, formatBytes(run.bytes)),
			]
				.filter(Boolean)
				.join(" · ");
		case "drill":
			return [
				run.path === "" ? t("scopeSample") : run.path,
				run.totalFiles === 0 ? "" : t("drillFiles", run.files, run.totalFiles),
				run.bytes === 0 ? "" : formatBytes(run.bytes),
			]
				.filter(Boolean)
				.join(" · ");
		case "check":
			return t("checkFacts", run.percent);
		default:
			return "";
	}
}
