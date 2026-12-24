// A page's accessibility tree as the text an inspection answers: a line per element, indented by depth, those a call
// can act on with a `[ref=e12]`. Pure: Chromium's nodes in, text out.

import type { CdpObject } from "./cdp.ts";

/** An element as Chromium names it: the session its frame lives in, and its node there. */
export type ElementAt = { readonly session: string; readonly node: number };

/** One frame's nodes, and the frames inside it by the node of the `<iframe>` holding each. */
export type FrameTree = {
	readonly session: string;
	readonly nodes: readonly CdpObject[];
	readonly inside: ReadonlyMap<number, FrameTree>;
};

/** Roles that say nothing by themselves: their children are drawn in their place. */
const PLAIN = new Set(["none", "generic", "InlineTextBox", "LineBreak", "RootWebArea", "presentation"]);

/** Roles whose elements are acted on. */
const ACTED = new Set([
	"button",
	"checkbox",
	"combobox",
	"gridcell",
	"link",
	"listbox",
	"menuitem",
	"menuitemcheckbox",
	"menuitemradio",
	"option",
	"radio",
	"searchbox",
	"slider",
	"spinbutton",
	"switch",
	"tab",
	"textbox",
	"treeitem",
]);

/** The states worth a word, and how each is written. */
const STATES = ["checked", "disabled", "expanded", "focused", "invalid", "pressed", "required", "selected"];

/** The longest name or text one line shows. */
const TEXT_MAX = 400;

/**
 * Draws `tree`, naming the elements a call can act on through `refOf`; at most `max` characters of whole lines.
 */
export function drawTree(
	tree: FrameTree,
	refOf: (at: ElementAt) => string,
	max: number,
): { readonly text: string; readonly cut: boolean } {
	const lines: string[] = [];
	let size = 0;
	let cut = false;
	const add = (depth: number, line: string) => {
		const whole = `${"  ".repeat(Math.min(depth, 20))}- ${line}`;
		if (cut || size + whole.length + 1 > max) {
			cut = true;
			return;
		}
		lines.push(whole);
		size += whole.length + 1;
	};
	const drawFrame = (frame: FrameTree, depth: number) => {
		const byId = new Map(frame.nodes.map((node) => [node.nodeId as string, node]));
		const root = frame.nodes.find((node) => node.parentId === undefined);
		if (root === undefined) return;
		// A stack of its own: a page nested thousands deep would overflow the call stack.
		const stack: { node: CdpObject; depth: number; within: string }[] = [{ node: root, depth, within: "" }];
		while (stack.length > 0 && !cut) {
			const { node, depth: at, within } = stack.pop()!;
			const role = String(node.role?.value ?? "");
			const name = clean(node.name?.value);
			const backend = node.backendDOMNodeId as number | undefined;
			const inner = backend === undefined ? undefined : frame.inside.get(backend);
			let next = at;
			let said = within;
			if (node.ignored !== true && role === "StaticText") {
				// The text a parent is already named by adds nothing.
				if (name !== "" && !within.includes(name)) add(at, `text: ${JSON.stringify(name)}`);
				continue;
			}
			if (node.ignored !== true && (!PLAIN.has(role) || (role === "generic" && focusable(node)))) {
				const acts = backend !== undefined && (ACTED.has(role) || focusable(node));
				const ref = acts ? ` [ref=${refOf({ session: frame.session, node: backend })}]` : "";
				// The reference first and the page's words quoted: no name can pass for a reference.
				add(at, `${role}${ref}${name === "" ? "" : ` ${JSON.stringify(name)}`}${details(node)}`);
				next = at + 1;
				// What the line says already, its own text elements need not repeat.
				said = `${name} ${clean(node.value?.value)}`;
			}
			if (inner !== undefined) {
				drawFrame(inner, next);
				continue;
			}
			const children = (node.childIds ?? []) as readonly string[];
			for (let i = children.length - 1; i >= 0; i--) {
				const child = byId.get(children[i]!);
				if (child !== undefined) stack.push({ node: child, depth: next, within: said });
			}
		}
	};
	drawFrame(tree, 0);
	return { text: lines.join("\n"), cut };
}

function clean(value: unknown): string {
	const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
	return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text;
}

function property(node: CdpObject, name: string): unknown {
	const properties = (node.properties ?? []) as readonly CdpObject[];
	return properties.find((each) => each.name === name)?.value?.value;
}

function focusable(node: CdpObject): boolean {
	return property(node, "focusable") === true;
}

/** A node's states, level, address and value, after its name. */
function details(node: CdpObject): string {
	const words: string[] = [];
	for (const state of STATES) {
		const value = property(node, state);
		if (value === true || value === "true") words.push(state);
		else if (value === "mixed") words.push(`${state}=mixed`);
		else if (state === "expanded" && value === false) words.push("collapsed");
	}
	const level = property(node, "level");
	if (typeof level === "number") words.push(`level=${level}`);
	const value = node.value?.value;
	const shown = typeof value === "number" ? String(value) : clean(value);
	const url = property(node, "url");
	return [
		words.length === 0 ? "" : ` (${words.join(", ")})`,
		shown === "" ? "" : ` value=${JSON.stringify(shown)}`,
		typeof url === "string" && node.role?.value === "link" ? ` <${url.slice(0, 200)}>` : "",
	].join("");
}

/**
 * The lines of the outline `text` that say `find`, in any case, each under the lines it lies in; cut at `max`
 * characters.
 */
export function foundIn(text: string, find: string, max: number): { readonly text: string; readonly cut: boolean } {
	const wanted = find.toLowerCase();
	const kept: string[] = [];
	/** The lines around the one read now, those not kept yet, by how deep they are. */
	let around: { readonly depth: number; readonly line: string }[] = [];
	let size = 0;
	for (const line of text.split("\n")) {
		const depth = line.length - line.trimStart().length;
		around = around.filter((each) => each.depth < depth);
		if (!line.toLowerCase().includes(wanted)) {
			around.push({ depth, line });
			continue;
		}
		const lines = [...around.map((each) => each.line), line];
		around = [];
		size += lines.reduce((sum, each) => sum + each.length + 1, 0);
		if (size > max) return { text: kept.join("\n"), cut: true };
		kept.push(...lines);
	}
	return { text: kept.join("\n"), cut: false };
}
