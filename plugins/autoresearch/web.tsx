// Web facet for `rcarmo.autoresearch`: an experiment's page, live while its trials run: the scorecard, the chart, the lab
// notebook and the setup, with Stop and Resume for people who may.

import { Button, Chip, Table } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type MakeProps,
	type ThingViewProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { toolCards } from "./cards.ts";
import { type Experiment, ExperimentKind, ExperimentView, type Outcome, type Trial } from "./contract.ts";
import styles from "./experiment.module.css";
import { formatChange, formatValue, OUTCOME_LABEL } from "./format.ts";
import { AutoresearchIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { TrialChart } from "./trial-chart.tsx";

const READ = ["experiment", "trials"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, ExperimentKind, {
		title: messages.message("kindTitle"),
		icon: AutoresearchIcon,
		make: { component: AskAnAgent },
		views: [
			{ id: ExperimentView, title: messages.message("view"), area: "main", component: ExperimentScreen, read: READ },
		],
	});
	self.contribute(Translations, messages.translations);
	toolCards(self);
});

/** "+ New" says how experiments start: an agent has to measure the baseline, so a person can't make one here. */
function AskAnAgent({ onState }: Pick<MakeProps<never>, "onState">) {
	const { t } = useMessages(messages);
	useMakeState(onState, () => ({ kind: "missing", line: t("agentsOnly") }), [t]);
	return <p className={styles.summary}>{t("makeHint")}</p>;
}

function ExperimentScreen({ held }: ThingViewProps<typeof ExperimentKind, typeof READ>) {
	const { experiment, trials } = held.data;
	const { t } = useMessages(messages);
	const write = held.can.write;
	const action = useAction(held);
	const running = experiment.status === "running";
	const waiting = running && experiment.waiting;
	const used = experiment.trials >= experiment.maxTrials;
	const state = waiting ? "statusWaiting" : running ? "statusRunning" : "statusStopped";
	return (
		<div className={styles.page} data-autoresearch-status={experiment.status}>
			<header className={styles.head}>
				<p className={styles.objective}>{experiment.objective}</p>
				<div className={styles.state}>
					<Chip.Root variant="soft" semantic={waiting ? "warning" : running ? "positive" : "neutral"}>
						<Chip.Label>{t(state)}</Chip.Label>
					</Chip.Root>
					{write !== undefined && (!running || waiting) && !used && (
						<Button
							hierarchy="secondary"
							pending={action.pending}
							onClick={() => action.run(async (ctx) => void (await write.resumeLoop({}, ctx)))}
						>
							{t("resume")}
						</Button>
					)}
					{write !== undefined && running && (
						<Button
							hierarchy="secondary"
							pending={action.pending}
							onClick={() => action.run(async (ctx) => void (await write.stopLoop({}, ctx)))}
						>
							{t("stop")}
						</Button>
					)}
				</div>
			</header>
			<ErrorLine text={action.error} />
			{running && (
				<output className={styles.running}>
					{experiment.running !== null
						? t("running", experiment.running.trial, experiment.running.hypothesis)
						: used
							? t("used")
							: waiting
								? t("waiting")
								: t("thinking")}
				</output>
			)}
			{experiment.summary !== "" && <p className={styles.summary}>{experiment.summary}</p>}
			<Scorecard experiment={experiment} trials={trials} />
			<TrialChart experiment={experiment} trials={trials} />
			<Notebook experiment={experiment} trials={trials} />
			<Setup experiment={experiment} />
		</div>
	);
}

type Shown = { readonly experiment: Experiment; readonly trials: readonly Trial[] };

function Scorecard({ experiment, trials }: Shown) {
	const { t } = useMessages(messages);
	const { baseline, bestTrial, metric, maxTrials } = experiment;
	// Runs that measured the unchanged code again move its best, but are no change.
	const best = bestTrial === 0 ? baseline : experiment.best;
	const kept = trials.filter(({ outcome }) => outcome === "kept").length;
	const tiles = [
		[t("best"), formatValue(best, metric.unit), t("bestFrom", bestTrial)],
		[t("change"), formatChange(best, baseline), t("versusBaseline")],
		[t("baseline"), formatValue(baseline, metric.unit), metric.name],
		[t("trialCount"), t("trialsOf", experiment.trials, maxTrials), t("keptCount", kept)],
	] as const;
	return (
		<dl className={styles.tiles}>
			{tiles.map(([label, figure, aside]) => (
				<div key={label} className={styles.tile}>
					<dt>{label}</dt>
					<dd className={styles.figure}>{figure}</dd>
					<dd className={styles.aside}>{aside}</dd>
				</div>
			))}
		</dl>
	);
}

const OUTCOME_TONE = {
	baseline: "neutral",
	kept: "positive",
	reverted: "neutral",
	failed: "negative",
	"checks-failed": "negative",
} as const satisfies Record<Outcome, string>;

function Notebook({ experiment: { metric, baseline }, trials }: Shown) {
	const { t } = useMessages(messages);
	return (
		<section>
			<h3 className={styles.sectionTitle}>{t("notebook")}</h3>
			<Table.Container>
				<Table.Root data-autoresearch-notebook="">
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell align="end">{t("columnTrial")}</Table.HeaderCell>
							<Table.HeaderCell measure={14}>{t("columnHypothesis")}</Table.HeaderCell>
							<Table.HeaderCell align="end">{t("columnValue")}</Table.HeaderCell>
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{/* The newest first: what a person watching looks for. */}
						{trials.toReversed().map((trial) => (
							<Table.Row key={trial.trial} data-autoresearch-trial={trial.trial}>
								<Table.Cell align="end" className={styles.number}>
									{trial.trial}
								</Table.Cell>
								<Table.Cell measure={14}>
									<div className={styles.entry}>
										{trial.trial > 0 && <span>{trial.hypothesis}</span>}
										<Chip.Root variant="soft" density="compact" semantic={OUTCOME_TONE[trial.outcome]}>
											<Chip.Label>{t(OUTCOME_LABEL[trial.outcome])}</Chip.Label>
										</Chip.Root>
										{trial.detail !== "" && <small>{trial.detail}</small>}
										{trial.note !== "" && <small>{trial.note}</small>}
										{trial.secondary.length > 0 && (
											<small>
												{trial.secondary
													.map(({ name, value }) => `${name} ${formatValue(value, "")}`)
													.join(" · ")}
											</small>
										)}
									</div>
								</Table.Cell>
								<Table.Cell align="end" className={styles.number}>
									{trial.value === null ? t("noValue") : formatValue(trial.value, metric.unit)}
									{trial.spread > 0 && (
										<div>
											<Table.CellSecondary>{`± ${formatValue(trial.spread, "")}`}</Table.CellSecondary>
										</div>
									)}
									{trial.trial > 0 && trial.value !== null && (
										<div>
											<Table.CellSecondary>{formatChange(trial.value, baseline)}</Table.CellSecondary>
										</div>
									)}
								</Table.Cell>
							</Table.Row>
						))}
					</Table.Body>
				</Table.Root>
			</Table.Container>
		</section>
	);
}

function Setup({ experiment }: { readonly experiment: Experiment }) {
	const { t } = useMessages(messages);
	const { samples, minImprovement, confirm, guards, scope, protect } = experiment;
	return (
		<section>
			<h3 className={styles.sectionTitle}>{t("setup")}</h3>
			<dl className={styles.setup}>
				<dt>{t("command")}</dt>
				<dd>
					<code>{experiment.command}</code>
				</dd>
				{experiment.checks !== "" && (
					<>
						<dt>{t("checks")}</dt>
						<dd>
							<code>{experiment.checks}</code>
						</dd>
					</>
				)}
				<dt>{t("rule")}</dt>
				<dd>
					{minImprovement === 0 ? t("ruleAny", samples) : t("ruleOf", samples, formatValue(minImprovement, ""))}
					{confirm && ` ${t("ruleConfirm")}`}
				</dd>
				{guards.length > 0 && (
					<>
						<dt>{t("guards")}</dt>
						<dd>
							{guards
								.map(({ name, direction, limit }) =>
									t(direction === "lower" ? "guardAtMost" : "guardAtLeast", name, formatValue(limit, "")),
								)
								.join(", ")}
						</dd>
					</>
				)}
				{scope.length > 0 && (
					<>
						<dt>{t("scope")}</dt>
						<dd>
							<code>{scope.join(", ")}</code>
						</dd>
					</>
				)}
				{protect.length > 0 && (
					<>
						<dt>{t("protect")}</dt>
						<dd>
							<code>{protect.join(", ")}</code>
						</dd>
					</>
				)}
				<dt>{t("branch")}</dt>
				<dd>
					<code>{experiment.branch}</code>
				</dd>
				<dt>{t("folder")}</dt>
				<dd>{experiment.folderRemoved ? t("folderRemoved") : <code>{experiment.folder}</code>}</dd>
			</dl>
		</section>
	);
}
