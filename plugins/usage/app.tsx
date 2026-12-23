// The Usage app: the month's budget burn, then totals, cost over time, providers, workspaces and sessions of a period.

import { Button, Container, Heading, Meter, Table } from "@earendil-works/elanor-react";
import type { Context, KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useNames,
} from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useCallback, useState } from "react";
import { BurnChart, CostChart } from "./charts.tsx";
import { MAX_BUDGET_USD, type Month, type Range, type Report, UsageReports } from "./contract.ts";
import { formatCost, formatStart, formatTokens } from "./format.ts";
import { messages } from "./messages.ts";
import {
	AmountCells,
	AmountHeaders,
	CAUSE_LABELS,
	Card,
	Providers,
	RangePicker,
	Summary,
	useReport,
} from "./parts.tsx";
import styles from "./usage.module.css";

const REVISION = ["revision"] as const;
/** Digits with a decimal point, and commas only between thousands. */
const AMOUNT = /^(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?$/;

type HeldReports = Held<typeof UsageReports, typeof REVISION>;

export function UsageAppView() {
	const { t } = useMessages(messages);
	const hold = useHeld(UsageReports, {}, REVISION);
	return (
		<div className={styles.app} data-usage-app={hold.kind}>
			<Container>
				<div className={styles.page}>
					<header className={styles.header}>
						<Heading level={1} size={2}>
							{t("title")}
						</Heading>
						<p className={styles.note}>{t("lead")}</p>
					</header>
					{hold.kind === "ready" ? <Dashboard held={hold.held} /> : null}
					{hold.kind === "loading" ? <p className={styles.note}>{t("loading")}</p> : null}
					{hold.kind === "unavailable" ? <p>{t("ownerOnly")}</p> : null}
					{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
				</div>
			</Container>
		</div>
	);
}

function Dashboard({ held }: { readonly held: HeldReports }) {
	const { t } = useMessages(messages);
	const [range, setRange] = useState<Range>("30d");
	const { plain } = held;
	const load = useCallback((of: Range, context: Context) => plain.report({ range: of }, context), [plain]);
	const { report, error } = useReport(load, range, held.data.revision);
	if (report === undefined) {
		return error === undefined ? <p className={styles.note}>{t("loading")}</p> : <ErrorLine text={error} />;
	}
	return (
		<>
			<ErrorLine text={error} />
			<Budget held={held} month={report.month} />
			<RangePicker onPick={setRange} range={range} />
			<div
				className={styles.period}
				data-stale={report.range === range ? undefined : ""}
				data-usage-report={report.range}
			>
				{report.totals.total === 0 && report.totals.cost === 0 ? (
					<Card title={t("emptyTitle")}>
						<p className={styles.note}>{t("emptyBody")}</p>
					</Card>
				) : (
					<Period report={report} />
				)}
			</div>
		</>
	);
}

function Budget({ held, month }: { readonly held: HeldReports; readonly month: Month }) {
	const { t } = useMessages(messages);
	const { budget, spent, projected } = month;
	const state =
		budget === null
			? undefined
			: spent > budget
				? "budgetOver"
				: projected > budget
					? "budgetOverSoon"
					: "budgetWithin";
	return (
		<Card title={t("budgetHeading")}>
			<div className={styles.budgetHead}>
				<div>
					<p className={styles.figure} data-usage-budget={state ?? "none"}>
						{budget === null
							? t("budgetSpent", formatCost(spent))
							: t("budgetSpentOf", formatCost(spent), formatCost(budget))}
					</p>
					<p className={styles.note}>
						{state === undefined ? null : (
							<strong className={state === "budgetWithin" ? undefined : styles.alert}>{t(state)}. </strong>
						)}
						{t("budgetProjected", formatCost(projected))}
					</p>
				</div>
				<BudgetForm budget={budget} held={held} key={budget} />
			</div>
			{budget === null ? null : (
				<Meter.Root
					aria-label={t("budgetHeading")}
					max={budget}
					semantic={state === "budgetOver" ? "negative" : state === "budgetOverSoon" ? "warning" : "neutral"}
					value={Math.min(spent, budget)}
				>
					<Meter.Track>
						<Meter.Indicator />
					</Meter.Track>
				</Meter.Root>
			)}
			<BurnChart month={month} />
		</Card>
	);
}

function BudgetForm({ held, budget }: { readonly held: HeldReports; readonly budget: number | null }) {
	const { t } = useMessages(messages);
	const saved = budget === null ? "" : String(budget);
	const [draft, setDraft] = useState(saved);
	const action = useAction(held);
	const text = draft.trim();
	const amount = AMOUNT.test(text) ? Number(text.replaceAll(",", "")) : Number.NaN;
	const valid = text === "" || (amount >= 0.01 && amount <= MAX_BUDGET_USD);

	const save = (event: FormEvent) => {
		event.preventDefault();
		if (!valid) return;
		void action.run((ctx) => held.plain.setBudget({ monthly: text === "" ? null : amount }, ctx));
	};
	return (
		<form className={styles.budgetForm} onSubmit={save}>
			<label>
				<span className={styles.note}>{t("budgetInputLabel")}</span>
				<input
					autoComplete="off"
					className={styles.input}
					data-usage-budget-input=""
					inputMode="decimal"
					onChange={(event) => setDraft(event.target.value)}
					placeholder={t("budgetPlaceholder")}
					type="text"
					value={draft}
				/>
			</label>
			<Button
				data-usage-budget-save=""
				disabled={!valid || text === saved}
				hierarchy="secondary"
				pending={action.pending}
				type="submit"
			>
				{t("budgetSave")}
			</Button>
			<ErrorLine text={valid ? action.error : t("budgetInvalid")} />
		</form>
	);
}

function Period({ report }: { readonly report: Report }) {
	const { t } = useMessages(messages);
	const { totals, undated, buckets, unit, range } = report;
	return (
		<>
			<Summary rebilled={report.rebilled} totals={totals} trackingSince={report.trackingSince} undated={undated} />
			{range === "today" ? null : (
				<Card title={t(unit === "day" ? "dailyHeading" : "monthlyHeading")}>
					<CostChart buckets={buckets} unit={unit} />
					<details className={styles.details}>
						<summary>{t("showFigures")}</summary>
						<Table.Container>
							<Table.Root>
								<Table.Head>
									<Table.Row>
										<Table.HeaderCell scope="col">{t(unit)}</Table.HeaderCell>
										<Table.HeaderCell align="end" scope="col">
											{t("cost")}
										</Table.HeaderCell>
										<Table.HeaderCell align="end" scope="col">
											{t("tokens")}
										</Table.HeaderCell>
									</Table.Row>
								</Table.Head>
								<Table.Body>
									{buckets.toReversed().map((bucket) => (
										<Table.Row key={bucket.start}>
											<Table.HeaderCell scope="row">{formatStart(bucket.start, true)}</Table.HeaderCell>
											<Table.Cell align="end">{formatCost(bucket.cost)}</Table.Cell>
											<Table.Cell align="end">{formatTokens(bucket.tokens)}</Table.Cell>
										</Table.Row>
									))}
								</Table.Body>
							</Table.Root>
						</Table.Container>
					</details>
				</Card>
			)}
			<Providers providers={report.providers} />
			<Causes report={report} />
			<Workspaces report={report} />
			<Sessions report={report} />
		</>
	);
}

function Causes({ report }: { readonly report: Report }) {
	const { t } = useMessages(messages);
	if (report.causes.length === 0) return null;
	return (
		<Card title={t("rebilled")}>
			<p className={styles.note}>{t("rebilledNote")}</p>
			<Table.Container fade>
				<Table.Root className={styles.table}>
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell scope="col">{t("cause")}</Table.HeaderCell>
							<Table.HeaderCell align="end" scope="col">
								{t("times")}
							</Table.HeaderCell>
							<Table.HeaderCell align="end" scope="col">
								{t("tokens")}
							</Table.HeaderCell>
							<Table.HeaderCell align="end" scope="col">
								{t("cost")}
							</Table.HeaderCell>
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{report.causes.map(({ cause, rebilled }) => (
							<Table.Row data-usage-cause={cause} key={cause}>
								<Table.HeaderCell scope="row">{t(CAUSE_LABELS[cause])}</Table.HeaderCell>
								<Table.Cell align="end">{formatTokens(rebilled.times)}</Table.Cell>
								<Table.Cell align="end">{formatTokens(rebilled.tokens)}</Table.Cell>
								<Table.Cell align="end">{formatCost(rebilled.cost)}</Table.Cell>
							</Table.Row>
						))}
					</Table.Body>
				</Table.Root>
			</Table.Container>
		</Card>
	);
}

function PlaceLink({
	id,
	name,
	exists,
	fallback,
}: {
	readonly id: string;
	readonly name: string;
	readonly exists: boolean;
	readonly fallback: string;
}) {
	const links = useLinks();
	if (!exists) return name || fallback;
	return (
		<a className={styles.link} href={links.href({ kind: "workspace", workspace: id as WorkspaceId })}>
			{name || fallback}
		</a>
	);
}

/** What Pi Roam calls a workspace: its name, or its kind's for one like Global. */
function usePlaceName() {
	const names = useNames();
	return ({ kind, name }: { readonly kind: string; readonly name: string }) =>
		kind === "" ? name : names.place(kind as KindName, name);
}

function Workspaces({ report }: { readonly report: Report }) {
	const { t } = useMessages(messages);
	const placeName = usePlaceName();
	return (
		<Card title={t("workspacesHeading")}>
			<p className={styles.note}>{t("workspacesNote")}</p>
			<Table.Container fade>
				<Table.Root className={styles.table}>
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell scope="col">{t("workspace")}</Table.HeaderCell>
							<Table.HeaderCell align="end" scope="col">
								{t("sessionCount")}
							</Table.HeaderCell>
							<AmountHeaders />
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{report.workspaces.map(({ workspace, kind, name, depth, exists, sessions, totals }) => (
							<Table.Row data-usage-workspace={name} key={workspace}>
								<Table.HeaderCell scope="row">
									<span className={styles.indent} style={{ "--depth": depth } as Record<string, number>}>
										<PlaceLink
											exists={exists}
											fallback={t("unknownWorkspace")}
											id={workspace}
											name={placeName({ kind, name })}
										/>
									</span>
								</Table.HeaderCell>
								<Table.Cell align="end">{formatTokens(sessions)}</Table.Cell>
								<AmountCells totals={totals} />
							</Table.Row>
						))}
					</Table.Body>
				</Table.Root>
			</Table.Container>
		</Card>
	);
}

function Sessions({ report }: { readonly report: Report }) {
	const { t } = useMessages(messages);
	const placeName = usePlaceName();
	return (
		<Card title={t("sessionsHeading")}>
			<Table.Container fade>
				<Table.Root className={styles.table}>
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell scope="col">{t("session")}</Table.HeaderCell>
							<Table.HeaderCell scope="col">{t("workspace")}</Table.HeaderCell>
							<AmountHeaders />
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{report.sessions.map(({ session, name, place, exists, totals }) => (
							<Table.Row data-usage-session={name} key={session}>
								<Table.HeaderCell scope="row">
									<PlaceLink exists={exists} fallback={t("unknownSession")} id={session} name={name} />
								</Table.HeaderCell>
								<Table.Cell>{placeName(place)}</Table.Cell>
								<AmountCells totals={totals} />
							</Table.Row>
						))}
					</Table.Body>
				</Table.Root>
			</Table.Container>
		</Card>
	);
}
