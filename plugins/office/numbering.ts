// Word's list numbering: a paragraph names a list and a level, and its marker is counted from the paragraphs before it.

import type { ListItem } from "./model.ts";
import { attribute, childOf, childrenOf, type Element, numberOf } from "./xml.ts";

/** A level of a list: how its number is written, the marker's pattern (`%1.%2.`) and its first number. */
type Level = { readonly format: string; readonly pattern: string; readonly start: number };

/** A document's lists, counting as their items are asked for in document order. */
export type Numbering = {
	/** The marker of the next item at `level` of list `list`; `undefined` for a list that marks nothing. */
	readonly next: (list: string, level: number) => ListItem | undefined;
};

/** The lists of `numbering.xml`'s root. */
export function numberingOf(root: Element | undefined): Numbering {
	const abstracts = new Map<string, Element>();
	for (const element of childrenOf(root, "abstractNum"))
		abstracts.set(attribute(element, "abstractNumId") ?? "", element);
	const lists = new Map<string, { readonly counts: string; readonly levels: ReadonlyMap<number, Level> }>();
	for (const element of childrenOf(root, "num")) {
		const id = attribute(element, "numId") ?? "";
		const abstract = attribute(childOf(element, "abstractNumId"), "val") ?? "";
		const levels = new Map<number, Level>();
		for (const level of childrenOf(abstracts.get(abstract), "lvl")) addLevel(levels, level);
		const overrides = childrenOf(element, "lvlOverride");
		for (const override of overrides) {
			const at = numberOf(override, "ilvl") ?? 0;
			const replaced = childOf(override, "lvl");
			if (replaced !== undefined) addLevel(levels, replaced);
			const start = numberOf(childOf(override, "startOverride"), "val");
			const level = levels.get(at);
			if (start !== undefined && level !== undefined) levels.set(at, { ...level, start });
		}
		// Lists of one definition count on together, unless one starts over.
		lists.set(id, { counts: overrides.length > 0 ? `list ${id}` : abstract, levels });
	}
	const counted = new Map<string, number[]>();
	return {
		next: (id, at) => {
			const list = lists.get(id);
			const level = list?.levels.get(at);
			if (list === undefined || level === undefined) return undefined;
			const counts = counted.get(list.counts) ?? [];
			counted.set(list.counts, counts);
			counts[at] = (counts[at] ?? level.start - 1) + 1;
			counts.length = at + 1; // a deeper level starts over
			if (level.format === "bullet") return { level: at, marker: "•" };
			if (level.format === "none") return undefined;
			const marker = level.pattern.replace(/%([1-9])/g, (_, digit: string) => {
				const shown = Number(digit) - 1;
				const one = list.levels.get(shown);
				return written(counts[shown] ?? one?.start ?? 1, one?.format ?? "decimal");
			});
			return marker.trim() === "" ? undefined : { level: at, marker: marker.trim() };
		},
	};
}

function addLevel(levels: Map<number, Level>, element: Element): void {
	levels.set(numberOf(element, "ilvl") ?? 0, {
		format: attribute(childOf(element, "numFmt"), "val") ?? "decimal",
		pattern: attribute(childOf(element, "lvlText"), "val") ?? "",
		start: numberOf(childOf(element, "start"), "val") ?? 1,
	});
}

/** `number` written in Word's or PowerPoint's number format `format`; plain digits for one not known here. */
export function written(number: number, format: string): string {
	if (/^(?:lower|upper)Letter$/.test(format)) {
		// a … z, aa, bb, …
		const letter = String.fromCharCode(97 + ((Math.max(1, number) - 1) % 26));
		const text = letter.repeat(Math.min(20, Math.floor((Math.max(1, number) - 1) / 26) + 1));
		return format === "upperLetter" ? text.toUpperCase() : text;
	}
	if (/^(?:lower|upper)Roman$/.test(format) && number > 0 && number < 4000) {
		let left = number;
		let text = "";
		for (const [value, digits] of ROMAN)
			while (left >= value) {
				text += digits;
				left -= value;
			}
		return format === "upperRoman" ? text : text.toLowerCase();
	}
	return format === "decimalZero" && number < 10 ? `0${number}` : String(number);
}

const ROMAN: readonly (readonly [number, string])[] = [
	[1000, "M"],
	[900, "CM"],
	[500, "D"],
	[400, "CD"],
	[100, "C"],
	[90, "XC"],
	[50, "L"],
	[40, "XL"],
	[10, "X"],
	[9, "IX"],
	[5, "V"],
	[4, "IV"],
	[1, "I"],
];
