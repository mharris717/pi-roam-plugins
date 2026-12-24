// The primary metric by trial: the best so far as a line, each kept trial a dot on it, reverted and failed ones beside it.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Point, plotOf } from "./chart.ts";
import type { Experiment, Trial } from "./contract.ts";
import styles from "./experiment.module.css";
import { formatChange, formatValue, OUTCOME_LABEL } from "./format.ts";
import { messages } from "./messages.ts";

const HEIGHT = 240;
const FRAME = { top: 16, bottom: HEIGHT - 28 } as const;
const TOOLTIP_WIDTH = 240;

export function TrialChart({
	experiment: { metric, baseline },
	trials,
}: {
	readonly experiment: Experiment;
	readonly trials: readonly Trial[];
}) {
	const { t } = useMessages(messages);
	const box = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(640);
	const [at, setAt] = useState<number>();
	useLayoutEffect(() => {
		const element = box.current;
		if (element === null || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (entry !== undefined && entry.contentRect.width > 0) setWidth(entry.contentRect.width);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const open = at !== undefined;
	// A finger that lifts leaves the readout open, so a tap elsewhere closes it.
	useEffect(() => {
		if (!open) return;
		const close = (event: Event) => {
			if (!(event.target instanceof Node && box.current?.contains(event.target))) setAt(undefined);
		};
		document.addEventListener("pointerdown", close);
		return () => document.removeEventListener("pointerdown", close);
	}, [open]);

	const tickText = (value: number) => formatValue(value, "");
	const frame = { ...FRAME, left: 56, right: width - 12 };
	const { points, ticks, best, labels } = plotOf(trials, frame);
	const baselineY = points[0]?.y;
	const measured = points.filter(({ y }) => y !== undefined).length;
	const active = at === undefined ? undefined : points[at];

	/** A trial's value and outcome in words. */
	const readout = (point: Point | undefined) => {
		if (point === undefined) return undefined;
		const { trial, outcome, value, hypothesis } = point.trial;
		const text = value === null ? t("noValue") : formatValue(value, metric.unit);
		const name = trial === 0 ? t("baseline") : `${t("columnTrial")} ${trial}, ${t(OUTCOME_LABEL[outcome])}`;
		return `${name}: ${text}${hypothesis === "" ? "" : `, ${hypothesis}`}`;
	};
	const onPointer = (event: PointerEvent<SVGSVGElement>) => {
		const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
		const step = (frame.right - frame.left) / Math.max(1, points.length - 1);
		setAt(Math.min(points.length - 1, Math.max(0, Math.round((x - frame.left) / step))));
	};
	const onKey = (event: KeyboardEvent) => {
		const last = points.length - 1;
		const now = at ?? last;
		const to = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: last }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		setAt(Math.min(last, Math.max(0, to)));
	};

	return (
		<section data-autoresearch-chart="">
			<h3 className={styles.sectionTitle}>
				{t("chartTitle", metric.unit === "" ? metric.name : `${metric.name} (${metric.unit})`)}{" "}
				<small>{t(metric.direction === "lower" ? "lowerIsBetter" : "higherIsBetter")}</small>
			</h3>
			<div
				className={styles.plot}
				ref={box}
				role="slider"
				tabIndex={0}
				aria-label={t("chartLabel", metric.name, measured)}
				aria-valuemin={0}
				aria-valuemax={points.length - 1}
				aria-valuenow={at ?? points.length - 1}
				aria-valuetext={readout(points[at ?? points.length - 1])}
				onKeyDown={onKey}
				onBlur={() => setAt(undefined)}
			>
				<svg
					aria-hidden="true"
					viewBox={`0 0 ${width} ${HEIGHT}`}
					height={HEIGHT}
					onPointerMove={onPointer}
					onPointerDown={onPointer}
					onPointerLeave={({ pointerType }) => pointerType === "mouse" && setAt(undefined)}
				>
					{ticks.map(({ value, y }) => (
						<g key={value}>
							<line className={styles.grid} x1={frame.left} x2={frame.right} y1={y} y2={y} />
							<text
								className={styles.axisText}
								x={frame.left - 8}
								y={y}
								textAnchor="end"
								dominantBaseline="middle"
							>
								{tickText(value)}
							</text>
						</g>
					))}
					{labels.map((index) => (
						<text key={index} className={styles.axisText} x={points[index]?.x} y={HEIGHT - 6} textAnchor="middle">
							{index}
						</text>
					))}
					{active !== undefined && (
						<line className={styles.crosshair} x1={active.x} x2={active.x} y1={FRAME.top} y2={FRAME.bottom} />
					)}
					{baselineY !== undefined && (
						<line className={styles.reference} x1={frame.left} x2={frame.right} y1={baselineY} y2={baselineY} />
					)}
					<path className={styles.best} d={best} />
					{points.map((point) => (
						<Mark key={point.trial.trial} point={point} />
					))}
					{baselineY !== undefined && (
						<text
							className={styles.referenceText}
							x={frame.right}
							y={baselineY < FRAME.top + 20 ? baselineY + 16 : baselineY - 6}
							textAnchor="end"
						>
							{`${t("baseline")} ${formatValue(baseline, metric.unit)}`}
						</text>
					)}
				</svg>
				{active !== undefined && (
					<div
						className={styles.tooltip}
						data-autoresearch-tooltip=""
						style={
							active.x > width / 2
								? { left: Math.max(0, active.x - TOOLTIP_WIDTH - 12) }
								: { left: active.x + 12 }
						}
					>
						<strong>
							{active.trial.value === null ? t("noValue") : formatValue(active.trial.value, metric.unit)}
							{active.trial.trial > 0 && active.trial.value !== null
								? ` (${formatChange(active.trial.value, baseline)})`
								: ""}
						</strong>
						{active.trial.trial === 0
							? t("baseline")
							: `${t("columnTrial")} ${active.trial.trial} · ${t(OUTCOME_LABEL[active.trial.outcome])}`}
						{active.trial.hypothesis !== "" && <div>{active.trial.hypothesis}</div>}
					</div>
				)}
			</div>
			<ul className={styles.legend}>
				<li>
					<svg width="20" height="12" aria-hidden="true">
						<path className={styles.best} d="M1 6H19" />
						<circle className={styles.kept} cx="10" cy="6" r="5" />
					</svg>
					{t("legendBest")}
				</li>
				<li>
					<svg width="12" height="12" aria-hidden="true">
						<circle className={styles.reverted} cx="6" cy="6" r="4" />
					</svg>
					{t("legendReverted")}
				</li>
				<li>
					<svg width="12" height="12" aria-hidden="true">
						<path className={styles.failed} d="M2 2L10 10M10 2L2 10" />
					</svg>
					{t("legendFailed")}
				</li>
				{points.some(({ beyond }) => beyond !== undefined) && (
					<li>
						<svg width="12" height="12" aria-hidden="true">
							<path className={styles.beyond} d="M2 8L6 4L10 8" />
						</svg>
						{t("legendBeyond")}
					</li>
				)}
			</ul>
		</section>
	);
}

function Mark({ point }: { readonly point: Point }) {
	const { x, y, beyond } = point;
	const out = beyond === "above" ? -1 : 1;
	return (
		<>
			<Shape point={point} />
			{beyond !== undefined && y !== undefined && (
				<path
					className={styles.beyond}
					d={`M${x - 4} ${y + 8 * out}L${x} ${y + 12 * out}L${x + 4} ${y + 8 * out}`}
				/>
			)}
		</>
	);
}

function Shape({ point: { trial, x, y } }: { readonly point: Point }) {
	// A failed trial with no value stands on the bottom line; one that failed its checks at the value it reached.
	if (trial.outcome === "failed" || trial.outcome === "checks-failed") {
		const height = y ?? FRAME.bottom;
		return <path className={styles.failed} d={`M${x - 4} ${height - 4}l8 8M${x + 4} ${height - 4}l-8 8`} />;
	}
	return trial.outcome === "reverted" ? (
		<circle className={styles.reverted} cx={x} cy={y} r="4" />
	) : (
		<circle className={styles.kept} cx={x} cy={y} r="5" />
	);
}
