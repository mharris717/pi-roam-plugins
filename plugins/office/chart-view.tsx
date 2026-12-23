// Draws a chart as the document's own: bars, lines, areas, points and pies in its colours, over a quiet grid. Its
// lengths are points, scaled with the place it stands in; pointing at a mark says its value.

import { type ReactNode, useMemo } from "react";
import { stackedValues, ticksFrom } from "./chart-scale.ts";
import { type Chart, keyed, type Series } from "./model.ts";
import styles from "./office.module.css";
import { formatted } from "./xlsx.ts";

/** How wide a character of the chart's type is, for the room its labels need. */
const CHARACTER = 5.2;
const LINE = 13;

type Size = { readonly width: number; readonly height: number };

/** `chart` drawn on `size`; `label` names it for who can't see it. */
export function ChartView({
	chart,
	size,
	label,
}: {
	readonly chart: Chart;
	readonly size: Size;
	readonly label: string;
}) {
	const { title, legend, series } = chart;
	const pie = series[0]?.form === "pie";
	const entries = pie
		? chart.categories.map((name, at) => ({ name, color: series[0]?.colors?.[at] ?? "" }))
		: series.map(({ name, color }) => ({ name, color }));
	const key = legend ? legendRows(entries, size.width) : [];
	const head = title === undefined ? 6 : 26;
	const plot = { left: 6, top: head, right: size.width - 6, bottom: size.height - 6 - key.length * LINE };
	return (
		<svg
			aria-label={label}
			className={styles.chart}
			data-office-chart=""
			role="img"
			viewBox={`0 0 ${size.width} ${size.height}`}
		>
			{title === undefined ? null : (
				<text className={styles.chartTitle} textAnchor="middle" x={size.width / 2} y={17}>
					{cut(title, size.width - 12, 7)}
				</text>
			)}
			{pie ? <Pie chart={chart} plot={plot} /> : <Axes chart={chart} plot={plot} />}
			{keyed(key).map(({ key: row, item }) => (
				<g key={row} transform={`translate(0 ${plot.bottom + 12 + Number(row) * LINE})`}>
					{item.map(({ name, color, x }) => (
						<g key={x} transform={`translate(${x} 0)`}>
							<rect fill={color} height={7} rx={1.5} width={7} y={-4} />
							<text x={11} y={3}>
								{name}
							</text>
						</g>
					))}
				</g>
			))}
		</svg>
	);
}

type Plot = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

/** The legend's entries in centred rows, each with its place; at most three rows. */
function legendRows(entries: readonly { readonly name: string; readonly color: string }[], width: number) {
	const rows: { name: string; color: string; x: number }[][] = [];
	let x = Number.POSITIVE_INFINITY;
	for (const { name, color } of entries) {
		const shown = cut(name, width * 0.4, CHARACTER);
		const room = shown.length * CHARACTER + 24;
		if (x + room > width - 8) {
			if (rows.length === 3) break;
			rows.push([]);
			x = 8;
		}
		rows.at(-1)?.push({ name: shown, color, x });
		x += room;
	}
	return rows.map((row) => {
		const last = row.at(-1);
		const end = last === undefined ? 0 : last.x + last.name.length * CHARACTER + 16;
		return row.map((entry) => ({ ...entry, x: Math.round(entry.x + (width - end) / 2 - 4) }));
	});
}

function cut(text: string, room: number, character: number): string {
	const most = Math.max(3, Math.floor(room / character));
	return text.length > most ? `${text.slice(0, most - 1)}…` : text;
}

function Axes({ chart, plot }: { readonly chart: Chart; readonly plot: Plot }) {
	const { categories, series, lying, pattern, labels } = chart;
	const marks = useMemo(() => stackedValues(chart), [chart]);
	const scatter = series[0]?.form === "scatter";
	const said = (value: number) => formatted(pattern, value, false);

	const ends = marks.flatMap((row, at) =>
		row.flatMap(({ from, to }, index) => (series[at]?.values[index] === undefined ? [] : [from, to])),
	);
	const values = scatter ? series.flatMap(({ values: own }) => own.filter((value) => value !== undefined)) : ends;
	const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
	const ticks = ticksFrom(low, high, chart.min, chart.max);
	const [bottom, top] = [ticks[0] ?? 0, ticks.at(-1) ?? 1];
	const texts = ticks.map(said);
	const longest = Math.max(...texts.map((text) => text.length)) * CHARACTER;

	const names = Math.min(plot.right / 3, Math.max(0, ...categories.map((name) => name.length)) * CHARACTER);
	const area = {
		left: plot.left + (lying ? names : longest) + 6,
		right: plot.right - (lying ? longest / 2 : 4),
		top: plot.top + 4,
		bottom: plot.bottom - LINE,
	};
	if (area.right - area.left < 10 || area.bottom - area.top < 10) return null;
	const share = (value: number) => (Math.min(top, Math.max(bottom, value)) - bottom) / (top - bottom || 1);
	/** Where `value` stands on the value axis. */
	const along = (value: number) =>
		lying
			? area.left + share(value) * (area.right - area.left)
			: area.bottom - share(value) * (area.bottom - area.top);
	const room = (lying ? area.bottom - area.top : area.right - area.left) / Math.max(1, categories.length);
	/** The middle of category `at`: a lying chart counts from below. */
	const middle = (at: number) => (lying ? area.bottom - (at + 0.5) * room : area.left + (at + 0.5) * room);

	const acrossTicks = scatter
		? ticksFrom(
				Math.min(0, ...series.flatMap(({ across }) => (across ?? []).filter((value) => value !== undefined))),
				Math.max(0, ...series.flatMap(({ across }) => (across ?? []).filter((value) => value !== undefined))),
			)
		: [];
	const [first, last] = [acrossTicks[0] ?? 0, acrossTicks.at(-1) ?? 1];
	const acrossAt = (value: number) => area.left + ((value - first) / (last - first || 1)) * (area.right - area.left);

	const bars = series.filter(({ form }) => form === "bar");
	const columns = chart.stacked === undefined ? Math.max(1, bars.length) : 1;
	const thick = Math.min(48, (room * 0.7) / columns);
	const every = Math.max(
		1,
		Math.ceil(
			lying
				? LINE / room
				: (Math.max(...categories.map((name) => Math.min(12, name.length))) * CHARACTER + 6) / room,
		),
	);

	const marksOf = (one: Series, at: number): ReactNode => {
		const own = marks[at] ?? [];
		const point = (index: number): readonly [number, number] | undefined => {
			const value = one.values[index];
			if (value === undefined) return undefined;
			if (!scatter) return [middle(index), along(own[index]?.to ?? 0)];
			const across = one.across?.[index];
			return across === undefined ? undefined : [acrossAt(across), along(value)];
		};
		const tip = (index: number) => {
			const value = one.values[index] ?? 0;
			const shown = chart.stacked === "share" ? formatted("General", value, false) : said(value);
			return <title>{`${scatter ? `${one.across?.[index]}` : categories[index]}\n${one.name}: ${shown}`}</title>;
		};
		if (one.form === "bar") {
			const place = chart.stacked === undefined ? bars.indexOf(one) : 0;
			return one.values.map((value, index) => {
				const mark = own[index];
				if (value === undefined || mark === undefined) return null;
				const [start, end] = [along(mark.from), along(mark.to)];
				const offset = (place - (columns - 1) / 2) * thick;
				const side = middle(index) + (lying ? -offset : offset) - thick / 2;
				const [from, length] = [Math.min(start, end), Math.abs(end - start)];
				const box = lying
					? { x: from, y: side, width: length, height: thick }
					: { x: side, y: from, width: thick, height: length };
				const name = `${at} ${index}`;
				return (
					<g key={name}>
						<rect {...box} className={styles.chartFill} fill={one.color}>
							{tip(index)}
						</rect>
						{labels === undefined || thick < 8 ? null : (
							<text
								textAnchor={lying ? "start" : "middle"}
								x={lying ? from + length + 3 : side + thick / 2}
								y={lying ? side + thick / 2 + 3 : from - 3}
							>
								{chart.stacked === undefined ? said(value) : null}
							</text>
						)}
					</g>
				);
			});
		}
		const runs: (readonly [number, number, number])[][] = [[]];
		for (let index = 0; index < one.values.length; index++) {
			const place = point(index);
			// A missing value leaves a gap.
			if (place !== undefined) runs.at(-1)?.push([...place, index]);
			else if (runs.at(-1)?.length !== 0) runs.push([]);
		}
		const path = (run: (typeof runs)[number]) =>
			run.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join("");
		return (
			<>
				{keyed(runs).map(({ key, item: run }) => {
					if (run.length === 0) return null;
					if (one.form !== "area")
						return scatter && !one.joined ? null : (
							<path className={styles.chartLine} d={path(run)} key={key} stroke={one.color} />
						);
					const back = [...run].reverse().map(([x, , index]) => `L${x} ${along(own[index]?.from ?? 0)}`);
					return <path d={`${path(run)}${back.join("")}Z`} fill={one.color} key={key} />;
				})}
				{runs.flat().map(([x, y, index]) => (
					// The mark to point at is larger than the one that shows.
					<g className={styles.chartPoint} key={index}>
						{one.form === "area" || runs.flat().length > 60 ? null : (
							<circle cx={x} cy={y} fill={one.color} r={3} />
						)}
						<circle cx={x} cy={y} fill="transparent" r={8}>
							{tip(index)}
						</circle>
					</g>
				))}
			</>
		);
	};

	return (
		<>
			{ticks.map((tick, at) => (
				<g key={tick}>
					<line
						className={styles.chartGrid}
						{...(lying
							? { x1: along(tick), x2: along(tick), y1: area.top, y2: area.bottom }
							: { x1: area.left, x2: area.right, y1: along(tick), y2: along(tick) })}
					/>
					<text
						textAnchor={lying ? "middle" : "end"}
						x={lying ? along(tick) : area.left - 4}
						y={lying ? area.bottom + 11 : along(tick) + 3}
					>
						{texts[at]}
					</text>
				</g>
			))}
			{scatter
				? acrossTicks.map((tick) => (
						<text key={tick} textAnchor="middle" x={acrossAt(tick)} y={area.bottom + 11}>
							{tick}
						</text>
					))
				: keyed(categories).map(({ key, item: name }) =>
						Number(key) % every !== 0 ? null : (
							<text
								key={key}
								textAnchor={lying ? "end" : "middle"}
								x={lying ? area.left - 4 : middle(Number(key))}
								y={lying ? middle(Number(key)) + 3 : area.bottom + 11}
							>
								{cut(name, lying ? names : Math.max(room * every, 12 * CHARACTER), CHARACTER)}
							</text>
						),
					)}
			{/* Areas lie behind lines, and what is stacked first lies in front. */}
			{keyed(series).map(({ key, item }) => (
				<g key={key}>{marksOf(item, Number(key))}</g>
			))}
			<line
				className={styles.chartAxis}
				{...(lying
					? { x1: along(0), x2: along(0), y1: area.top, y2: area.bottom }
					: { x1: area.left, x2: area.right, y1: along(0), y2: along(0) })}
			/>
		</>
	);
}

function Pie({ chart, plot }: { readonly chart: Chart; readonly plot: Plot }) {
	const [one] = chart.series;
	const amounts = (one?.values ?? []).map((value) => Math.max(0, value ?? 0));
	const total = amounts.reduce((sum, value) => sum + value, 0);
	const radius = Math.min(plot.right - plot.left, plot.bottom - plot.top) / 2 - 4;
	if (one === undefined || total === 0 || radius <= 0) return null;
	const [x, y] = [(plot.left + plot.right) / 2, (plot.top + plot.bottom) / 2];
	const open = radius * (chart.hole ?? 0);
	const at = (turn: number, far: number) =>
		`${x + Math.sin(turn * 2 * Math.PI) * far} ${y - Math.cos(turn * 2 * Math.PI) * far}`;
	let before = 0;
	return keyed(amounts).map(({ key, item: amount }) => {
		if (amount === 0) return null;
		const share = amount / total;
		// A whole circle has no arc of its own: it ends a hair before it starts.
		const [from, to] = [before / total, (before + Math.min(amount, total * 0.99999)) / total];
		before += amount;
		const wide = share > 0.5 ? 1 : 0;
		const inner = open === 0 ? `L${x} ${y}` : `L${at(to, open)}A${open} ${open} 0 ${wide} 0 ${at(from, open)}`;
		const percent = formatted("0%", share, false);
		const value = formatted(chart.pattern, amount, false);
		const [labelX, labelY] = at((from + to) / 2, open === 0 ? radius * 0.65 : (radius + open) / 2).split(" ");
		return (
			<g key={key}>
				<path
					className={styles.chartFill}
					d={`M${at(from, radius)}A${radius} ${radius} 0 ${wide} 1 ${at(to, radius)}${inner}Z`}
					fill={one.colors?.[Number(key)]}
				>
					<title>{`${chart.categories[Number(key)]}: ${value} (${percent})`}</title>
				</path>
				{chart.labels === undefined || share < 0.05 ? null : (
					<text className={styles.sliceLabel} textAnchor="middle" x={labelX} y={Number(labelY) + 3}>
						{chart.labels === "share" ? percent : value}
					</text>
				)}
			</g>
		);
	});
}
