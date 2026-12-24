// The Usage app's two charts: cost per day or month as columns, and the month's running spend against its budget.
// Each is one series in one hue. The pointer or the arrow keys pick a column; its figures show in a tooltip.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useState } from "react";
import type { Bucket, Month } from "./contract.ts";
import { axisMax, formatCost, formatStart, formatTokens } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./usage.module.css";

/** From this many positions on, the outer labels are wider than their columns: they keep inside the plot. */
const WIDE_SLOTS = 13;

type Tip = { readonly title: string; readonly rows: readonly (readonly [value: string, label: string])[] };

function Plot({
	label,
	count,
	slots,
	max,
	ticks,
	tip,
	children,
	name,
}: {
	readonly label: string;
	/** How many positions hold data; the axis has `slots`. */
	readonly count: number;
	readonly slots: number;
	readonly max: number;
	/** The labels under the axis: a position and its text. */
	readonly ticks: readonly (readonly [index: number, text: string])[];
	readonly tip: (index: number) => Tip;
	readonly children: (active: number | undefined) => ReactNode;
	readonly name: string;
}) {
	const [active, setActive] = useState<number>();
	const shown = active === undefined || active >= count ? undefined : active;
	const last = count - 1;

	const onPointer = (event: PointerEvent<HTMLDivElement>) => {
		const box = event.currentTarget.getBoundingClientRect();
		if (box.width === 0) return;
		const index = Math.floor(((event.clientX - box.left) / box.width) * slots);
		setActive(Math.min(last, Math.max(0, index)));
	};
	const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
		const from = shown ?? last;
		const next = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key];
		if (next === undefined) return;
		event.preventDefault();
		setActive(Math.min(last, Math.max(0, next)));
	};

	const current = tip(shown ?? last);
	const at = ((shown ?? last) + 0.5) / slots;
	return (
		<div className={styles.plot} data-usage-chart={name}>
			<div aria-hidden="true" className={styles.yAxis}>
				{[max, max / 2, 0].map((value) => (
					<span key={value}>{formatCost(value)}</span>
				))}
			</div>
			<div
				aria-label={label}
				aria-valuemax={count}
				aria-valuemin={1}
				aria-valuenow={(shown ?? last) + 1}
				aria-valuetext={[current.title, ...current.rows.map(([value, text]) => `${text} ${value}`)].join(", ")}
				className={styles.canvas}
				onBlur={() => setActive(undefined)}
				onFocus={() => setActive((index) => index ?? last)}
				onKeyDown={onKey}
				onPointerDown={onPointer}
				onPointerLeave={() => setActive(undefined)}
				onPointerMove={onPointer}
				role="slider"
				tabIndex={0}
			>
				<div className={styles.grid} />
				{children(shown)}
				{shown === undefined ? null : (
					<div
						aria-hidden="true"
						className={styles.tooltip}
						data-side={at > 0.5 ? "start" : "end"}
						data-usage-tooltip=""
						style={{ "--at": `${at * 100}%` } as CSSProperties}
					>
						<span>{current.title}</span>
						{current.rows.map(([value, text]) => (
							<span key={text}>
								<strong>{value}</strong> {text}
							</span>
						))}
					</div>
				)}
			</div>
			<div aria-hidden="true" className={styles.xAxis}>
				{ticks.map(([index, text]) => (
					<span
						data-edge={
							slots < WIDE_SLOTS ? undefined : index === 0 ? "start" : index === slots - 1 ? "end" : undefined
						}
						key={index}
						style={{ "--at": `${((index + 0.5) / slots) * 100}%` } as CSSProperties}
					>
						{text}
					</span>
				))}
			</div>
		</div>
	);
}

/** Up to four evenly spread positions of `slots`, the first and last among them. */
function spread(slots: number): number[] {
	const parts = Math.min(3, slots - 1);
	if (parts <= 0) return [0];
	return Array.from({ length: parts + 1 }, (_, part) => Math.round((part * (slots - 1)) / parts));
}

export function CostChart({ buckets, unit }: { readonly buckets: readonly Bucket[]; readonly unit: "day" | "month" }) {
	const { t } = useMessages(messages);
	if (buckets.length === 0) return null;
	const max = axisMax(Math.max(0, ...buckets.map((bucket) => bucket.cost)));
	return (
		<Plot
			count={buckets.length}
			label={t(unit === "day" ? "dailyHeading" : "monthlyHeading")}
			max={max}
			name="cost"
			slots={buckets.length}
			ticks={spread(buckets.length).map((index) => [index, formatStart(buckets[index]!.start)])}
			tip={(index) => {
				const { start, cost, tokens } = buckets[index]!;
				return {
					title: formatStart(start, true),
					rows: [
						[formatCost(cost), t("cost")],
						[formatTokens(tokens), t("tokens")],
					],
				};
			}}
		>
			{(active) => (
				<div className={styles.columns}>
					{buckets.map((bucket, index) => (
						<div className={styles.slot} key={bucket.start}>
							<div
								className={styles.column}
								data-active={index === active ? "" : undefined}
								data-usage-column={bucket.start}
								style={{ blockSize: `${(bucket.cost / max) * 100}%` }}
							/>
						</div>
					))}
				</div>
			)}
		</Plot>
	);
}

export function BurnChart({ month }: { readonly month: Month }) {
	const { t } = useMessages(messages);
	const slots = month.daysInMonth;
	const running: number[] = [];
	for (const cost of month.days) running.push((running.at(-1) ?? 0) + cost);
	const max = axisMax(Math.max(month.spent, month.budget ?? 0));
	const x = (index: number) => ((index + 0.5) / slots) * 100;
	const y = (value: number) => 100 - (value / max) * 100;
	const line = running.map((value, index) => `${x(index)},${y(value)}`).join(" ");
	const startOf = (index: number) => `${month.month}-${String(index + 1).padStart(2, "0")}`;
	const lastIndex = running.length - 1;

	return (
		<Plot
			count={running.length}
			label={t("burnChartLabel")}
			max={max}
			name="burn"
			slots={slots}
			ticks={spread(slots).map((index) => [index, formatStart(startOf(index))])}
			tip={(index) => ({
				title: formatStart(startOf(index), true),
				rows: [
					[formatCost(running[index]!), t("spentSoFar")],
					[formatCost(month.days[index]!), t("spentThatDay")],
					...(month.budget === null ? [] : [[formatCost(month.budget), t("budgetName")] as const]),
				],
			})}
		>
			{(active) => {
				const dot = active ?? lastIndex;
				return (
					<>
						{month.budget === null ? null : (
							<div
								className={styles.budgetLine}
								data-usage-budget-line=""
								style={{ insetBlockStart: `${y(month.budget)}%` }}
							>
								<span>{t("budgetLine", formatCost(month.budget))}</span>
							</div>
						)}
						<svg aria-hidden="true" className={styles.lines} preserveAspectRatio="none" viewBox="0 0 100 100">
							<polygon points={`${x(0)},100 ${line} ${x(lastIndex)},100`} />
							<polyline points={line} />
						</svg>
						{active === undefined ? null : (
							<div className={styles.crosshair} style={{ insetInlineStart: `${x(active)}%` }} />
						)}
						<div
							className={styles.dot}
							style={{ insetBlockStart: `${y(running[dot]!)}%`, insetInlineStart: `${x(dot)}%` }}
						/>
					</>
				);
			}}
		</Plot>
	);
}
