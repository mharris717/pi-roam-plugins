// A session's Usage pane, beside its transcript: the session's totals, its prompt-cache misses and its models.

import { Table } from "@earendil-works/elanor-react";
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type Held, NotAvailable, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useState } from "react";
import { type Range, type SessionReport, SessionUsage } from "./contract.ts";
import { formatCost, formatGap, formatMoment, formatTokens } from "./format.ts";
import { messages } from "./messages.ts";
import { CAUSE_LABELS, Card, Providers, RangePicker, Summary, useReport } from "./parts.tsx";
import styles from "./usage.module.css";

const REVISION = ["revision"] as const;

export function UsagePaneView({ session }: SidePartProps<undefined>) {
	return <SessionUsageView key={session} session={session} />;
}

export function SessionUsageView({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(SessionUsage, { session }, REVISION);
	return (
		<div className={styles.pane} data-usage-pane={hold.kind}>
			{hold.kind === "ready" ? <SessionDashboard held={hold.held} /> : null}
			{hold.kind === "loading" ? <p className={styles.note}>{t("loading")}</p> : null}
			{hold.kind === "unavailable" ? (
				<>
					<NotAvailable />
					<p className={styles.note}>{t("sessionRefused")}</p>
				</>
			) : null}
			{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
		</div>
	);
}

function SessionDashboard({ held }: { readonly held: Held<typeof SessionUsage, typeof REVISION> }) {
	const { t } = useMessages(messages);
	const [range, setRange] = useState<Range>("all");
	const { plain } = held;
	const load = useCallback((of: Range, context: Context) => plain.report({ range: of }, context), [plain]);
	const { report, error } = useReport(load, range, held.data.revision);
	return (
		<>
			<RangePicker onPick={setRange} range={range} />
			<ErrorLine text={error} />
			{report === undefined ? (
				error === undefined ? (
					<p className={styles.note}>{t("loading")}</p>
				) : null
			) : (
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
						<>
							<Summary
								rebilled={report.rebilled}
								totals={report.totals}
								trackingSince={report.trackingSince}
								undated={report.undated}
							/>
							<Misses report={report} />
							<Providers compact providers={report.providers} />
						</>
					)}
				</div>
			)}
		</>
	);
}

function Misses({ report }: { readonly report: SessionReport }) {
	const { t } = useMessages(messages);
	if (report.rebills.length === 0) return null;
	return (
		<Card title={t("rebilled")}>
			<p className={styles.note}>{t("rebilledNote")}</p>
			<Table.Container fade>
				<Table.Root className={styles.table}>
					<Table.Head>
						<Table.Row>
							<Table.HeaderCell scope="col">{t("cause")}</Table.HeaderCell>
							<Table.HeaderCell align="end" scope="col">
								{t("tokens")}
							</Table.HeaderCell>
							<Table.HeaderCell align="end" scope="col">
								{t("cost")}
							</Table.HeaderCell>
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{report.rebills.map(({ id, at, cause, gap, model, tokens, cost }) => (
							<Table.Row data-usage-rebill={cause} key={id}>
								<Table.HeaderCell scope="row">
									{t(CAUSE_LABELS[cause])}
									<p className={styles.note}>{t("rebillDetail", formatMoment(at), model, formatGap(gap))}</p>
								</Table.HeaderCell>
								<Table.Cell align="end">{formatTokens(tokens)}</Table.Cell>
								<Table.Cell align="end">{formatCost(cost)}</Table.Cell>
							</Table.Row>
						))}
					</Table.Body>
				</Table.Root>
			</Table.Container>
		</Card>
	);
}
