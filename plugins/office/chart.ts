// A chart as the data it draws: the values cached in the file, as a table of categories by series.

import type { Cell, Table } from "./model.ts";
import type { PackageFile } from "./package-file.ts";
import { formatted } from "./xlsx.ts";
import { childOf, childrenOf, descendantsOf, type Element, numberOf, textOf } from "./xml.ts";

/** How many categories of a chart are read. */
const POINTS_MAX = 2_000;

/** The chart in `part` as a table, its title the caption; `undefined` without any cached values. */
export function chartTable(file: PackageFile, part: string): Table | undefined {
	const chart = childOf(file.xml(part), "chart");
	const series = descendantsOf(childOf(chart, "plotArea"), "ser").map((element) => ({
		name: textOf(descendantsOf(childOf(element, "tx"), "v")[0]).trim(),
		categories: pointsOf(childOf(element, "cat") ?? childOf(element, "xVal")),
		values: pointsOf(childOf(element, "val") ?? childOf(element, "yVal")),
	}));
	const count = Math.min(
		POINTS_MAX,
		Math.max(
			0,
			...series.flatMap(({ categories, values }) => [...categories.keys(), ...values.keys()]).map((at) => at + 1),
		),
	);
	if (count === 0) return undefined;
	const title = descendantsOf(childOf(chart, "title"), "t").map(textOf).join("").trim();
	const categories = series.find((one) => one.categories.size > 0)?.categories;
	const rows = [["", ...series.map(({ name }, at) => name || `Series ${at + 1}`)].map(cellOf)];
	for (let at = 0; at < count; at++)
		rows.push(
			[categories?.get(at) ?? String(at + 1), ...series.map(({ values }) => values.get(at) ?? "")].map(cellOf),
		);
	return { kind: "table", rows, caption: title === "" ? "Chart" : `Chart: ${title}` };
}

/** The cached points of a series' `data`, by index. */
function pointsOf(data: Element | undefined): Map<number, string> {
	const points = new Map<number, string>();
	const cache = ["strCache", "numCache", "strLit", "numLit"].flatMap((name) => descendantsOf(data, name))[0];
	const pattern = textOf(childOf(cache, "formatCode")) || "General";
	for (const point of childrenOf(cache, "pt")) {
		const at = numberOf(point, "idx");
		if (at === undefined || at < 0 || at >= POINTS_MAX) continue;
		const text = textOf(childOf(point, "v"));
		const number = cache?.name.startsWith("num") && text.trim() !== "" ? Number(text) : Number.NaN;
		points.set(at, Number.isFinite(number) ? formatted(pattern, number, false) : text);
	}
	return points;
}

function cellOf(text: string): Cell {
	return { blocks: [{ kind: "paragraph", runs: [{ text }] }] };
}
