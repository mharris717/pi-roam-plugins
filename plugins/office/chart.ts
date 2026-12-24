// A chart from the values cached in the file: as a table of categories by series, which the agents read, and as what the
// viewers draw, in the document's own colours. Forms that aren't drawn (radar, bubble, surface, stock, a second value
// axis) stay a table.

import { DocumentFailure } from "./failure.ts";
import type { Cell, Chart, Series, Table } from "./model.ts";
import type { PackageFile } from "./package-file.ts";
import { formatted } from "./xlsx.ts";
import { attribute, childOf, childrenOf, descendantsOf, type Element, isOn, numberOf, textOf } from "./xml.ts";

/** How many categories of a chart are read. */
const POINTS_MAX = 2_000;

/** The colour a filling element (`solidFill`) says, by the document's theme. */
type ColorOf = (container: Element | undefined) => string | undefined;

/** The drawn forms, by the element of the plot that holds their series. */
const FORMS: ReadonlyMap<string, Series["form"]> = new Map([
	["barChart", "bar"],
	["bar3DChart", "bar"],
	["lineChart", "line"],
	["line3DChart", "line"],
	["areaChart", "area"],
	["area3DChart", "area"],
	["scatterChart", "scatter"],
	["pieChart", "pie"],
	["pie3DChart", "pie"],
	["doughnutChart", "pie"],
]);

/**
 * The chart in `part` as a table, its title the caption; `undefined` without any cached values, or for a damaged one: the
 * rest of its document still reads.
 */
export function chartTable(file: PackageFile, part: string, color: ColorOf): Table | undefined {
	try {
		return tableIn(file, part, color);
	} catch (error) {
		if (error instanceof DocumentFailure) throw error;
		return undefined;
	}
}

function tableIn(file: PackageFile, part: string, color: ColorOf): Table | undefined {
	const chart = childOf(file.xml(part), "chart");
	const plot = childOf(chart, "plotArea");
	const series = descendantsOf(plot, "ser").map((element) => ({
		name: textOf(descendantsOf(childOf(element, "tx"), "v")[0]).trim(),
		categories: pointsOf(childOf(element, "cat") ?? childOf(element, "xVal")),
		values: pointsOf(childOf(element, "val") ?? childOf(element, "yVal")),
	}));
	let count = 0;
	for (const { categories, values } of series)
		for (const points of [categories, values]) for (const at of points.keys()) count = Math.max(count, at + 1);
	if (count === 0) return undefined;
	const title = descendantsOf(childOf(chart, "title"), "t").map(textOf).join("").trim();
	const known = series.find((one) => one.categories.size > 0)?.categories;
	const categories = Array.from({ length: count }, (_, at) => known?.get(at)?.text ?? String(at + 1));
	const names = series.map(({ name }, at) => name || `Series ${at + 1}`);
	const rows = [
		["", ...names].map(cellOf),
		...categories.map((category, at) =>
			[category, ...series.map(({ values }) => values.get(at)?.text ?? "")].map(cellOf),
		),
	];
	const drawn = drawnChart(chart, categories, names, color);
	return {
		kind: "table",
		rows,
		caption: title === "" ? "Chart" : `Chart: ${title}`,
		...(drawn === undefined ? {} : { chart: { ...drawn, ...(title === "" ? {} : { title }) } }),
	};
}

/** What is drawn of `chart`; `undefined` for a form that isn't. */
function drawnChart(
	chart: Element | undefined,
	categories: readonly string[],
	names: readonly string[],
	color: ColorOf,
): Chart | undefined {
	const plot = childOf(chart, "plotArea");
	const groups = childrenOf(plot).filter(({ name }) => name.endsWith("Chart"));
	const forms = groups.map(({ name }) => FORMS.get(name));
	if (groups.length === 0 || forms.includes(undefined)) return undefined;
	// A pie, a scatter and lying bars share their plot with nothing; a second value axis has its own scale.
	const lying = groups.some((group) => attribute(childOf(group, "barDir"), "val") === "bar");
	const axes = childrenOf(plot, "valAx");
	if (groups.length > 1 && (lying || forms.includes("pie") || forms.includes("scatter"))) return undefined;
	if (axes.length > 1 && !forms.includes("scatter")) return undefined;

	const accent = (at: number) => color(schemeColor(`accent${(at % 6) + 1}`)) ?? "#4472c4";
	const series = groups.flatMap((group, place) =>
		childrenOf(group, "ser").map((element): Omit<Series, "name"> => {
			const at = numberOf(childOf(element, "idx"), "val") ?? 0;
			const form = forms[place] ?? "bar";
			const properties = childOf(element, "spPr");
			const line = childOf(properties, "ln");
			const own = form === "line" || form === "scatter" ? childOf(line, "solidFill") : undefined;
			const across = pointsOf(childOf(element, "xVal"));
			return {
				form,
				color: color(own ?? childOf(properties, "solidFill") ?? childOf(line, "solidFill")) ?? accent(at),
				values: numbers(pointsOf(childOf(element, "val") ?? childOf(element, "yVal")), categories.length),
				...(form !== "scatter"
					? {}
					: {
							across: categories.map(
								(_, index) => across.get(index)?.number ?? (across.size > 0 ? undefined : index + 1),
							),
							joined: joins(group, line),
						}),
				...(form === "pie" ? { colors: sliceColors(element, categories.length, color, accent) } : {}),
			};
		}),
	);
	const [group] = groups;
	const grouping = attribute(childOf(group, "grouping"), "val");
	const scaling = childOf(axes.at(-1), "scaling");
	const [min, max] = [numberOf(childOf(scaling, "min"), "val"), numberOf(childOf(scaling, "max"), "val")];
	const labels = [childOf(group, "dLbls"), ...childrenOf(group, "ser").map((one) => childOf(one, "dLbls"))];
	const shows = (name: string) => labels.some((label) => isOn(attribute(childOf(label, name), "val")));
	const hole = numberOf(childOf(group, "holeSize"), "val");
	return {
		categories,
		series: series.map((one, at) => ({ ...one, name: names[at] ?? "" })),
		lying,
		...(grouping === "stacked" ? { stacked: "sum" as const } : {}),
		...(grouping === "percentStacked" ? { stacked: "share" as const } : {}),
		...(min === undefined ? {} : { min }),
		...(max === undefined ? {} : { max }),
		pattern: grouping === "percentStacked" ? "0%" : patternOf(plot),
		legend: childOf(chart, "legend") !== undefined,
		...(shows("showPercent") ? { labels: "share" as const } : shows("showVal") ? { labels: "value" as const } : {}),
		...(group?.name === "doughnutChart" ? { hole: Math.min(90, Math.max(10, hole ?? 50)) / 100 } : {}),
	};
}

/** Whether a line joins the points of scatter `group`'s series, whose own is `line`. */
function joins(group: Element, line: Element | undefined): boolean {
	return childOf(line, "noFill") === undefined && attribute(childOf(group, "scatterStyle"), "val") !== "marker";
}

/** The colours of a pie's `count` slices: those set one by one, else the theme's in turn. */
function sliceColors(series: Element, count: number, color: ColorOf, accent: (at: number) => string): string[] {
	const own = new Map(
		childrenOf(series, "dPt").map((point) => [
			numberOf(childOf(point, "idx"), "val"),
			color(childOf(point, "spPr", "solidFill")),
		]),
	);
	return Array.from({ length: count }, (_, at) => own.get(at) ?? accent(at));
}

function schemeColor(value: string): Element {
	return {
		name: "solidFill",
		attributes: {},
		children: [{ name: "schemeClr", attributes: { val: value }, children: [] }],
	};
}

/** The number format of the plot's values: its axis' own, else the values'. */
function patternOf(plot: Element | undefined): string {
	const axis = childOf(childrenOf(plot, "valAx").at(-1), "numFmt");
	const own = isOn(attribute(axis, "sourceLinked")) ? undefined : attribute(axis, "formatCode");
	const values = descendantsOf(plot, "val")[0] ?? descendantsOf(plot, "yVal")[0];
	return own || textOf(descendantsOf(values, "formatCode")[0]) || "General";
}

type Point = { readonly text: string; readonly number?: number };

/** The cached points of a series' `data`, by index. */
function pointsOf(data: Element | undefined): Map<number, Point> {
	const points = new Map<number, Point>();
	const cache = ["strCache", "numCache", "strLit", "numLit"].flatMap((name) => descendantsOf(data, name))[0];
	const pattern = textOf(childOf(cache, "formatCode")) || "General";
	for (const point of childrenOf(cache, "pt")) {
		const at = numberOf(point, "idx");
		if (at === undefined || at < 0 || at >= POINTS_MAX) continue;
		const text = textOf(childOf(point, "v"));
		const number = cache?.name.startsWith("num") && text.trim() !== "" ? Number(text) : Number.NaN;
		points.set(at, Number.isFinite(number) ? { text: formatted(pattern, number, false), number } : { text });
	}
	return points;
}

function numbers(points: ReadonlyMap<number, Point>, count: number): (number | undefined)[] {
	return Array.from({ length: count }, (_, at) => points.get(at)?.number);
}

function cellOf(text: string): Cell {
	return { blocks: [{ kind: "paragraph", runs: [{ text }] }] };
}
