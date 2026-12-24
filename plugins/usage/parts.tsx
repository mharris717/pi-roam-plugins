// What the Usage app and a session's Usage pane share: reading a report, its summary and its table of providers.

import { Heading, SegmentedControl, Stack, Table } from "@earendil-works/elanor-react";
import {
	BACKGROUND_CONTEXT,
	type Context,
	type KindName,
	matchesWords,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { SearchField, useErrorText, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { Fragment, type ReactNode, useEffect, useId, useState } from "react";
import {
	addTotals,
	cacheHitRate,
	emptyTotals,
	type ProviderRow,
	RANGES,
	type Range,
	type Rebilled,
	type Totals,
} from "./contract.ts";
import { formatCost, formatPercent, formatStart, formatTokens } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./usage.module.css";

const RANGE_LABELS = {
	today: "rangeToday",
	"7d": "range7d",
	"30d": "range30d",
	month: "rangeMonth",
	all: "rangeAll",
} as const;
/** The report's day and names move on without new usage: read it again this often. */
const REFRESH_MS = 5 * 60_000;

export const CAUSE_LABELS = {
	model: "causeModel",
	idle: "causeIdle",
	prompt: "causePrompt",
	unknown: "causeUnknown",
} as const;

/** Reads a report through `load`, again when `range` or `revision` changes and every few minutes. */
export function useReport<R>(
	load: (range: Range, context: Context) => Promise<R>,
	range: Range,
	revision: number,
): { readonly report: R | undefined; readonly error: string | undefined } {
	const errorText = useErrorText();
	const [report, setReport] = useState<R>();
	const [error, setError] = useState<unknown>();
	const [clock, setClock] = useState(0);

	useEffect(() => {
		const timer = setInterval(() => setClock((count) => count + 1), REFRESH_MS);
		return () => clearInterval(timer);
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision or clock tick asks for the report again.
	useEffect(() => {
		const request = new AbortController();
		load(range, withAbortSignal(request.signal, BACKGROUND_CONTEXT)).then(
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
	}, [load, range, revision, clock]);

	return { report, error: error === undefined ? undefined : errorText(error) };
}

export function RangePicker({ range, onPick }: { readonly range: Range; readonly onPick: (range: Range) => void }) {
	const { t } = useMessages(messages);
	return (
		<SegmentedControl.Root
			aria-label={t("rangeLabel")}
			onValueChange={([next]) => {
				if (next !== undefined) onPick(next as Range);
			}}
			value={[range]}
		>
			{RANGES.map((value) => (
				<SegmentedControl.Item data-usage-range={value} key={value} value={value}>
					{t(RANGE_LABELS[value])}
				</SegmentedControl.Item>
			))}
		</SegmentedControl.Root>
	);
}

export function Card({ title, children }: { readonly title: string; readonly children: ReactNode }) {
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

export function promptOf(totals: Totals): number {
	return totals.input + totals.cacheRead + totals.cacheWrite;
}

export function Tile({
	label,
	value,
	note,
}: {
	readonly label: string;
	readonly value: ReactNode;
	readonly note?: string;
}) {
	return (
		<div className={styles.tile} data-usage-tile={label}>
			<dt className={styles.note}>{label}</dt>
			<dd className={styles.figure}>{value}</dd>
			{note === undefined ? null : <dd className={styles.note}>{note}</dd>}
		</div>
	);
}

export function Summary({
	totals,
	undated,
	rebilled,
	trackingSince,
}: {
	readonly totals: Totals;
	readonly undated: Totals;
	readonly rebilled: Rebilled;
	readonly trackingSince: string;
}) {
	const { t } = useMessages(messages);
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
					note={t("cacheNote", formatTokens(totals.cacheRead), formatTokens(totals.cacheWrite))}
					value={formatPercent(cacheHitRate(totals))}
				/>
				<Tile
					label={t("rebilled")}
					note={
						rebilled.times === 0
							? t("rebilledNone")
							: t("rebilledTimes", rebilled.times, formatTokens(rebilled.tokens))
					}
					value={formatCost(rebilled.cost)}
				/>
			</dl>
			{undated.total > 0 || undated.cost > 0 ? (
				<p className={styles.note} data-usage-undated="">
					{t(
						"undatedNote",
						formatCost(undated.cost),
						formatTokens(undated.total),
						formatStart(trackingSince, true),
					)}
				</p>
			) : null}
		</>
	);
}

export function CostText({ totals }: { readonly totals: Totals }) {
	const { t } = useMessages(messages);
	return totals.cost === 0 && totals.total > 0 ? t("noPrice") : formatCost(totals.cost);
}

/** `compact`: for a narrow pane, tokens and cost alone. */
interface AmountProps {
	readonly compact?: boolean;
}

export function AmountHeaders({ compact = false }: AmountProps) {
	const { t } = useMessages(messages);
	const columns = compact ? (["tokens", "cost"] as const) : (["prompt", "output", "cacheHit", "cost"] as const);
	return columns.map((column) => (
		<Table.HeaderCell align="end" key={column} measure="nowrap" scope="col">
			{t(column)}
		</Table.HeaderCell>
	));
}

export function AmountCells({ totals, compact = false }: AmountProps & { readonly totals: Totals }) {
	return (
		<>
			{compact ? (
				<Table.Cell align="end">{formatTokens(totals.total)}</Table.Cell>
			) : (
				<>
					<Table.Cell align="end">{formatTokens(promptOf(totals))}</Table.Cell>
					<Table.Cell align="end">{formatTokens(totals.output)}</Table.Cell>
					<Table.Cell align="end">{formatPercent(cacheHitRate(totals))}</Table.Cell>
				</>
			)}
			<Table.Cell align="end">
				<CostText totals={totals} />
			</Table.Cell>
		</>
	);
}

/** The rows `query` finds: a provider by its name with all its models, else its models that match and their sums. */
function filtered(providers: readonly ProviderRow[], query: string, tools: string): readonly ProviderRow[] {
	const text = query.trim();
	if (text === "") return providers;
	return providers.flatMap((provider) => {
		if (matchesWords(provider.provider === "" ? tools : provider.name, text)) return [provider];
		const models = provider.models.filter(({ model }) => matchesWords(model, text));
		if (models.length === 0) return [];
		const totals = models.reduce((sum, model) => addTotals(sum, model.totals), emptyTotals());
		return [{ ...provider, models, totals }];
	});
}

export function Providers({ providers, compact }: AmountProps & { readonly providers: readonly ProviderRow[] }) {
	const { t } = useMessages(messages);
	const [query, setQuery] = useState("");
	const shown = filtered(providers, query, t("tools"));
	return (
		<Card title={t("providersHeading")}>
			{providers.reduce((count, { models }) => count + models.length, 0) > 1 ? (
				<div className={styles.filter}>
					<SearchField autoFocus={false} onChange={setQuery} placeholder={t("filterModels")} value={query} />
				</div>
			) : null}
			{shown.length === 0 ? (
				<p className={styles.note}>{t("filterNone")}</p>
			) : (
				<Table.Container fade>
					<Table.Root className={styles.table}>
						<Table.Head>
							<Table.Row>
								<Table.HeaderCell scope="col">{t("provider")}</Table.HeaderCell>
								<AmountHeaders compact={compact} />
							</Table.Row>
						</Table.Head>
						<Table.Body>
							{shown.map(({ provider, kind, name, totals, models }) => {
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
											<AmountCells compact={compact} totals={totals} />
										</Table.Row>
										{models.map((model) => (
											<Table.Row className={styles.model} data-usage-model={model.model} key={model.model}>
												<Table.Cell>
													<span
														className={styles.indent}
														style={{ "--depth": 1 } as Record<string, number>}
													>
														{model.model}
													</span>
												</Table.Cell>
												<AmountCells compact={compact} totals={model.totals} />
											</Table.Row>
										))}
									</Fragment>
								);
							})}
						</Table.Body>
					</Table.Root>
				</Table.Container>
			)}
		</Card>
	);
}
