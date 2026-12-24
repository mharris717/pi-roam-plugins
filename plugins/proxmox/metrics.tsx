// The recorded figures of a guest or a node as small charts: one measure each on its own scale, all over the same
// time, so a spike in one can be read against the others. The pointer, or the arrow keys, read the values at a time.
import { SegmentedControl } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type PointerEvent, useEffect, useState } from "react";
import type { MetricPoint, Timeframe } from "./contract.ts";
import type { ClusterHeld } from "./dashboard.tsx";
import { bytes, clock, percent } from "./format.ts";
import { messages } from "./messages.ts";
import styles from "./proxmox.module.css";

const TIMEFRAMES: readonly Timeframe[] = ["hour", "day", "week"];
/** Proxmox records a point a minute at most: reading more often shows nothing new. */
const REFRESH_MS = 60_000;

const rate = (value: number) => `${bytes(value)}/s`;

type Series = {
	readonly key: "cpu" | "memory" | "network" | "disk";
	readonly value: (point: MetricPoint) => number | null;
	readonly write: (value: number) => string;
	/** The least its scale reaches to, so that idle noise doesn't fill the chart. */
	readonly least: number;
};

const sum = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));

const SERIES: readonly Series[] = [
	{ key: "cpu", value: (point) => point.cpu, write: percent, least: 0.1 },
	{ key: "memory", value: (point) => point.memory, write: bytes, least: 1024 },
	{ key: "network", value: (point) => sum(point.netIn, point.netOut), write: rate, least: 1024 },
	{ key: "disk", value: (point) => sum(point.diskRead, point.diskWrite), write: rate, least: 1024 },
];

export function Metrics({
	held,
	node,
	vmid,
}: {
	readonly held: ClusterHeld;
	readonly node: string;
	readonly vmid: number | null;
}) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(held);
	const read = held.can.read;
	const [timeframe, setTimeframe] = useState<Timeframe>("hour");
	const [points, setPoints] = useState<readonly MetricPoint[]>();
	const [at, setAt] = useState<number>();
	useEffect(() => {
		if (read === undefined) return;
		let shown = true;
		const load = () =>
			void overlap((ctx) => read.metrics({ node, vmid, timeframe }, ctx)).then((answer) => {
				if (shown && answer.kind === "done") setPoints(answer.value);
			});
		load();
		const timer = setInterval(load, REFRESH_MS);
		return () => {
			shown = false;
			clearInterval(timer);
		};
	}, [read, overlap, node, vmid, timeframe]);
	const charts = SERIES.filter(({ value }) => points?.some((point) => value(point) !== null));
	return (
		<div className={styles.section} data-proxmox-metrics={points?.length}>
			<div className={styles.toolbar}>
				<h4 className={styles.subtitle}>{t("metrics")}</h4>
				<SegmentedControl.Root<Timeframe>
					aria-label={t("timeframe")}
					value={[timeframe]}
					onValueChange={([next]) => {
						if (next === undefined) return;
						setAt(undefined);
						setTimeframe(next);
					}}
				>
					{TIMEFRAMES.map((each) => (
						<SegmentedControl.Item key={each} value={each} data-proxmox-timeframe={each}>
							{t(each)}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>
			<ErrorLine text={error} />
			{points === undefined ? null : charts.length === 0 ? (
				<p className={styles.muted}>{t("noMetrics")}</p>
			) : (
				<div className={styles.charts}>
					{charts.map((series) => (
						<Chart key={series.key} series={series} points={points} at={at} onAt={setAt} />
					))}
				</div>
			)}
		</div>
	);
}

const WIDTH = 300;
const HEIGHT = 72;

function Chart({
	series: { key, value, write, least },
	points,
	at,
	onAt,
}: {
	readonly series: Series;
	readonly points: readonly MetricPoint[];
	/** The index of the point read, if any: shared by the charts beside it. */
	readonly at: number | undefined;
	readonly onAt: (at: number | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const values = points.map(value);
	const known = values.filter((each) => each !== null);
	const peak = Math.max(...known);
	const top = Math.max(least, peak) * 1.1;
	const x = (index: number) => (points.length < 2 ? 0 : (index / (points.length - 1)) * WIDTH);
	const y = (each: number) => HEIGHT - (each / top) * HEIGHT;
	const last = values.findLastIndex((each) => each !== null);
	const index = at === undefined ? last : Math.min(at, points.length - 1);
	const read = values[index] ?? null;
	const point = points[index];
	const words = read === null ? t("noValue") : write(read);
	const follow = (event: PointerEvent<HTMLElement>) => {
		const box = event.currentTarget.getBoundingClientRect();
		const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
		onAt(Math.round(share * (points.length - 1)));
	};
	const step = (event: KeyboardEvent) => {
		const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
		if (by === 0) return;
		event.preventDefault();
		onAt(Math.min(points.length - 1, Math.max(0, index + by)));
	};
	return (
		<figure className={styles.chart} data-proxmox-chart={key}>
			<figcaption className={styles.figureHead}>
				<span className={styles.muted}>{t(`metric_${key}`)}</span>
				<span className={styles.reading}>{words}</span>
			</figcaption>
			<div
				role="slider"
				tabIndex={0}
				className={styles.plot}
				aria-label={t(`metric_${key}`)}
				aria-valuemin={0}
				aria-valuemax={points.length - 1}
				aria-valuenow={index}
				aria-valuetext={point === undefined ? words : `${words}, ${clock(point.at)}`}
				onPointerMove={follow}
				onPointerDown={follow}
				onPointerLeave={() => onAt(undefined)}
				onKeyDown={step}
				onBlur={() => onAt(undefined)}
			>
				<svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
					<path className={styles.area} d={areas(values, x, y)} />
					<path className={styles.curve} d={lines(values, x, y)} />
				</svg>
				{at === undefined || point === undefined ? null : (
					<>
						<span className={styles.cursor} style={{ insetInlineStart: `${(x(index) / WIDTH) * 100}%` }} />
						{read === null ? null : (
							<span
								className={styles.dot}
								style={{
									insetInlineStart: `${(x(index) / WIDTH) * 100}%`,
									top: `${(y(read) / HEIGHT) * 100}%`,
								}}
							/>
						)}
					</>
				)}
			</div>
			<div className={styles.figureHead}>
				<span className={styles.muted}>
					{point === undefined ? "" : at === undefined ? clock(points[0]?.at ?? point.at) : clock(point.at)}
				</span>
				<span className={styles.muted}>{t("peak", write(peak))}</span>
			</div>
		</figure>
	);
}

/** The stretches of `values` without a gap: from Proxmox while a guest was off, there is none. */
function runs(values: readonly (number | null)[]): (readonly [number, number])[][] {
	const all: (readonly [number, number])[][] = [[]];
	values.forEach((value, index) => {
		if (value === null) all.push([]);
		else all.at(-1)?.push([index, value]);
	});
	return all.filter((run) => run.length > 0);
}

type Scale = (value: number) => number;

function lines(values: readonly (number | null)[], x: Scale, y: Scale): string {
	return runs(values)
		.map((run) => run.map(([index, value], nth) => `${nth === 0 ? "M" : "L"}${place(x(index), y(value))}`).join(""))
		.join("");
}

function areas(values: readonly (number | null)[], x: Scale, y: Scale): string {
	return runs(values)
		.map((run) => {
			const [first, last] = [run[0]?.[0] ?? 0, run.at(-1)?.[0] ?? 0];
			const top = run.map(([index, value]) => `L${place(x(index), y(value))}`).join("");
			return `M${place(x(first), HEIGHT)}${top}L${place(x(last), HEIGHT)}Z`;
		})
		.join("");
}

function place(x: number, y: number): string {
	return `${x.toFixed(1)} ${y.toFixed(1)}`;
}
