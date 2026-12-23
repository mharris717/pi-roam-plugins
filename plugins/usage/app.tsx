// The Usage app: the month's budget burn, then totals, cost over time, providers, workspaces and sessions of a period.

import { Button, Container, Heading, Meter, SegmentedControl, Stack, Table } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type KindName, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	useAction,
	useErrorText,
	useHeld,
	useLinks,
	useMessages,
	useNames,
} from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { type FormEvent, Fragment, type ReactNode, useEffect, useId, useState } from "react";
import { BurnChart, CostChart } from "./charts.tsx";
import {
	cacheHitRate,
	MAX_BUDGET_USD,
	type Month,
	RANGES,
	type Range,
	type Report,
	type Totals,
	UsageReports,
} from "./contract.ts";
import { formatCost, formatPercent, formatStart, formatTokens } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./usage.module.css";

const REVISION = ["revision"] as const;
const RANGE_LABELS = { "7d": "range7d", "30d": "range30d", month: "rangeMonth", all: "rangeAll" } as const;
/** The report's day and names move on without new usage: read it again this often. */
const REFRESH_MS = 5 * 60_000;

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

function useReport(held: HeldReports, range: Range) {
	const errorText = useErrorText();
	const [report, setReport] = useState<Report>();
	const [error, setError] = useState<unknown>();
	const [clock, setClock] = useState(0);
	const { revision } = held.data;
	const { plain } = held;

	useEffect(() => {
		const timer = setInterval(() => setClock((count) => count + 1), REFRESH_MS);
		return () => clearInterval(timer);
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision or clock tick asks for the report again.
	useEffect(() => {
		const request = new AbortController();
		plain.report({ range }, withAbortSignal(request.signal, BACKGROUND_CONTEXT)).then(
			(next) => {
				if (request.signal.aborted) return;
				setReport(next);
				setError(undefined);
			},
			(reason: unknown) => {
				if (!request.signal.aborted) setError(reason);
			},
		);
		return () => request.abort();
	}, [plain, range, revision, clock]);

	return { report, error: error === undefined ? undefined : errorText(error) };
}

function Dashboard({ held }: { readonly held: HeldReports }) {
	const { t } = useMessages(messages);
	const [range, setRange] = useState<Range>("30d");
	const { report, error } = useReport(held, range);
	if (report === undefined) {
		return error === undefined ? <p className={styles.note}>{t("loading")}</p> : <ErrorLine text={error} />;
	}
	return (
		<>
			<ErrorLine text={error} />
			<Budget held={held} month={report.month} />
			<SegmentedControl.Root
				aria-label={t("rangeLabel")}
				onValueChange={([next]) => {
					if (next !== undefined) setRange(next as Range);
				}}
				value={[range]}
			>
				{RANGES.map((value) => (
					<SegmentedControl.Item data-usage-range={value} key={value} value={value}>
						{t(RANGE_LABELS[value])}
					</SegmentedControl.Item>
				))}
			</SegmentedControl.Root>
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

function Card({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	const id = useId();
	return (
		<section aria-labelledby={id} className={styles.card}>
			<Heading id={id} level={2} size={5}>
				{title}
			</Heading>
			{children}
		</section>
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
	const amount = Number(text);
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

function promptOf(totals: Totals): number {
	return totals.input + totals.cacheRead + totals.cacheWrite;
}

function Tile({ label, value, note }: { readonly label: string; readonly value: ReactNode; readonly note?: string }) {
	return (
		<div className={styles.tile} data-usage-tile={label}>
			<dt className={styles.note}>{label}</dt>
			<dd className={styles.figure}>{value}</dd>
			{note === undefined ? null : <dd className={styles.note}>{note}</dd>}
		</div>
	);
}

function Period({ report }: { readonly report: Report }) {
	const { t } = useMessages(messages);
	const { totals, undated, buckets, unit } = report;
	return (
		<>
			<dl className={styles.tiles}>
				<Tile label={t("cost")} value={<CostText totals={totals} />} />
				<Tile
					label={t("tokens")}
					note={t("tokensNote", formatTokens(promptOf(totals)), formatTokens(totals.output))}
					value={formatTokens(totals.total)}
				/>
				<Tile
					label={t("cacheHit")}
					note={t("cacheNote", formatTokens(totals.cacheRead), formatTokens(promptOf(totals)))}
					value={formatPercent(cacheHitRate(totals))}
				/>
				<Tile label={t("cacheWrite")} value={formatTokens(totals.cacheWrite)} />
			</dl>
			{undated.total > 0 || undated.cost > 0 ? (
				<p className={styles.note} data-usage-undated="">
					{t(
						"undatedNote",
						formatCost(undated.cost),
						formatTokens(undated.total),
						formatStart(report.trackingSince, true),
					)}
				</p>
			) : null}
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
			<Providers report={report} />
			<Workspaces report={report} />
			<Sessions report={report} />
		</>
	);
}

function CostText({ totals }: { readonly totals: Totals }) {
	const { t } = useMessages(messages);
	return totals.cost === 0 && totals.total > 0 ? t("noPrice") : formatCost(totals.cost);
}

function AmountHeaders() {
	const { t } = useMessages(messages);
	return (["prompt", "output", "cacheHit", "cost"] as const).map((column) => (
		<Table.HeaderCell align="end" key={column} measure="nowrap" scope="col">
			{t(column)}
		</Table.HeaderCell>
	));
}

function AmountCells({ totals }: { readonly totals: Totals }) {
	return (
		<>
			<Table.Cell align="end">{formatTokens(promptOf(totals))}</Table.Cell>
			<Table.Cell align="end">{formatTokens(totals.output)}</Table.Cell>
			<Table.Cell align="end">{formatPercent(cacheHitRate(totals))}</Table.Cell>
			<Table.Cell align="end">
				<CostText totals={totals} />
			</Table.Cell>
		</>
	);
}

function Providers({ report }: { readonly report: Report }) {
	const { t } = useMessages(messages);
	return (
		<Card title={t("providersHeading")}>
			<Table.Container fade>
				<Table.Root className={styles.table}>
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell scope="col">{t("provider")}</Table.HeaderCell>
							<AmountHeaders />
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{report.providers.map(({ provider, kind, name, totals, models }) => {
							const title = provider === "" ? t("tools") : name || t("unknownProvider");
							return (
								<Fragment key={provider}>
									<Table.Row data-usage-provider={title}>
										<Table.HeaderCell scope="row">
											<Stack align="center" direction="row" gap="xSmall" wrap="nowrap">
												{kind === "" ? null : <ProviderMark kind={kind as KindName} name={title} />}
												<span>{title}</span>
											</Stack>
										</Table.HeaderCell>
										<AmountCells totals={totals} />
									</Table.Row>
									{models.map((model) => (
										<Table.Row className={styles.model} data-usage-model={model.model} key={model.model}>
											<Table.Cell>
												<span className={styles.indent} style={{ "--depth": 1 } as Record<string, number>}>
													{model.model}
												</span>
											</Table.Cell>
											<AmountCells totals={model.totals} />
										</Table.Row>
									))}
								</Fragment>
							);
						})}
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
