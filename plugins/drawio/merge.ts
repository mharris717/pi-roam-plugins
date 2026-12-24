// Two people's work on one diagram put together: what a person drew since the file was last read, and what the file says
// now (an agent's edit). Cell by cell, by id: a cell only one side changed takes that change, a cell both changed is
// merged attribute by attribute (the person's drawing wins where both set the same one), and a cell one side deleted
// stays when the other changed it. What nobody changed keeps the file's own spelling, so a save is a small diff.

import { canonical, isNote, same } from "./diagram.ts";
import type { XmlElement } from "./xml.ts";

/** `ours` and `theirs`, both made from `base`, as one `mxfile`. */
export function mergeDiagrams(base: XmlElement, ours: XmlElement, theirs: XmlElement): XmlElement {
	return merged(base, ours, theirs);
}

/** What names `node` among its siblings; `undefined` for one that has no name of its own (a waypoint). */
function keyOf(node: XmlElement): string | undefined {
	const id = node.attributes.get("id");
	if (id !== undefined) return `#${id}`;
	if (node.name === "mxPoint" && !node.attributes.has("as")) return undefined;
	return `${node.name}/${node.attributes.get("as") ?? ""}`;
}

/** `nodes` by key; `undefined` when one has none or two share one. */
function keyed(nodes: readonly XmlElement[]): ReadonlyMap<string, XmlElement> | undefined {
	const byKey = new Map<string, XmlElement>();
	for (const node of nodes) {
		const key = keyOf(node);
		if (key === undefined || byKey.has(key)) return undefined;
		byKey.set(key, node);
	}
	return byKey;
}

function merged(base: XmlElement | undefined, ours: XmlElement, theirs: XmlElement): XmlElement {
	if (same(ours, theirs) || (base !== undefined && same(base, ours))) return theirs;
	if (ours.name !== theirs.name && cellOf(ours) !== undefined && cellOf(theirs) !== undefined)
		return mergedData(base, ours, theirs);
	const attributes = new Map<string, string>();
	for (const name of new Set([...theirs.attributes.keys(), ...ours.attributes.keys()])) {
		const [was, mine, other] = [base, ours, theirs].map((node) => node?.attributes.get(name));
		const value = mine === was || (isNote(theirs.name, name) && base !== undefined) ? other : mine;
		if (value !== undefined) attributes.set(name, value);
	}
	const text = ours.text === base?.text ? theirs.text : ours.text;
	return { ...theirs, attributes, text, children: mergedChildren(base, ours, theirs) };
}

/**
 * A cell that one side has with data of its own (an `object` around its `mxCell`) and the other without, put together
 * with data; without, where one side took all of it away.
 */
function mergedData(base: XmlElement | undefined, ours: XmlElement, theirs: XmlElement): XmlElement {
	const name = ours.name === "mxCell" ? theirs.name : ours.name;
	const both = merged(base && withData(base, name), withData(ours, name), withData(theirs, name));
	const had = base !== undefined && base.name !== "mxCell";
	if (!had || [...both.attributes.keys()].some((key) => key !== "id" && key !== "label")) return both;
	const cell = cellOf(both)!;
	const own = [...both.attributes].map(([key, value]) => [key === "label" ? "value" : key, value] as const);
	return { ...cell, attributes: new Map([...own, ...cell.attributes]) };
}

/** `node` as an element `name` around its `mxCell`, which has the cell's id and its label. */
function withData(node: XmlElement, name: string): XmlElement {
	if (node.name !== "mxCell") return { ...node, name };
	const { id, value = "", ...rest } = Object.fromEntries(node.attributes);
	const attributes = new Map([["label", value], ...(id === undefined ? [] : [["id", id] as const])]);
	return { ...node, name, attributes, children: [{ ...node, attributes: new Map(Object.entries(rest)) }] };
}

function mergedChildren(base: XmlElement | undefined, ours: XmlElement, theirs: XmlElement): readonly XmlElement[] {
	const was = keyed(base?.children ?? []);
	const mine = keyed(ours.children);
	const others = keyed(theirs.children);
	if (was === undefined || mine === undefined || others === undefined) {
		const form = (node: XmlElement | undefined) => node?.children.map(canonical).join();
		return form(ours) === form(base) ? theirs.children : ours.children;
	}
	const kept = new Map<string, XmlElement>();
	for (const key of new Set([...others.keys(), ...mine.keys()])) {
		const [before, my, other] = [was.get(key), mine.get(key), others.get(key)];
		if (my !== undefined && other !== undefined) kept.set(key, merged(before, my, other));
		else {
			// On one side only: new there, or deleted on the other; a deletion holds unless this side changed it since.
			const left = (my ?? other)!;
			if (before === undefined || !same(before, left)) kept.set(key, left);
		}
	}
	if (theirs.name === "root") restoreParents(kept, was, mine, others);
	const keys = ordered([...was.keys()], [...mine.keys()], [...others.keys()]).filter((key) => kept.has(key));
	for (const key of kept.keys()) if (!keys.includes(key)) keys.push(key);
	return keys.map((key) => kept.get(key)!);
}

/** The cell `node` is or wraps: a cell with data of its own is an `object` around its `mxCell`. */
export function cellOf(node: XmlElement): XmlElement | undefined {
	return node.name === "mxCell" ? node : node.children.find((child) => child.name === "mxCell");
}

/** Puts back every group or layer a kept cell sits in that the other side deleted. */
function restoreParents(kept: Map<string, XmlElement>, ...sides: readonly ReadonlyMap<string, XmlElement>[]): void {
	// Cells added on the way are visited too: a `Map` iterates what is set while it is iterated.
	for (const node of kept.values()) {
		const parent = cellOf(node)?.attributes.get("parent");
		if (parent === undefined || kept.has(`#${parent}`)) continue;
		const lost = sides.map((side) => side.get(`#${parent}`)).find((found) => found !== undefined);
		if (lost !== undefined) kept.set(`#${parent}`, lost);
	}
}

/**
 * The keys of both sides in one order (a later cell draws over an earlier one): theirs, unless only ours moved cells
 * about, with the keys only the other side has put after the one they follow there.
 */
function ordered(was: readonly string[], mine: readonly string[], others: readonly string[]): string[] {
	const moved = (now: readonly string[]) => {
		const both = new Set(now.filter((key) => was.includes(key)));
		return was.filter((key) => both.has(key)).join("\n") !== [...both].join("\n");
	};
	const [lead, rest] = moved(mine) && !moved(others) ? [mine, others] : [others, mine];
	const keys = [...lead];
	const seen = new Set(keys);
	rest.forEach((key, index) => {
		if (seen.has(key)) return;
		seen.add(key);
		keys.splice(index === 0 ? 0 : keys.indexOf(rest[index - 1]!) + 1, 0, key);
	});
	return keys;
}
