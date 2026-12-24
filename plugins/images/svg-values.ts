// What resvg can't read in an SVG, settled before it draws: CSS's `var()` and `light-dark()`, which it takes for black,
// and draw.io's notice for viewers without HTML labels, which it would draw across the picture.

/** The attributes that hold colours or CSS. */
const PAINTED = /(\s(?:style|fill|stroke|color|stop-color|flood-color|lighting-color)\s*=\s*)("[^"]*"|'[^']*')/g;
const TAG = /<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
const SHEET = /(<style[^>]*>)([\s\S]*?)(<\/style>)/g;
const DEFINED = /(--[\w-]+)\s*:\s*([^;{}]*)/g;
const CALL = /(?<![\w-])(var|light-dark)\(/i;

/**
 * An empty group a browser takes from its `switch`, so that nothing of the switch shows: draw.io writes one with "Text is
 * not SVG - cannot display" as the choice after it.
 */
const NOTICE = /<switch>\s*<g\s+requiredFeatures="[^"]*"\s*\/>(?:(?!<switch)[\s\S])*?<\/switch>/g;

/** How deep one value may name others: a variable that names itself ends there. */
const DEEPEST = 8;

/** `svg` with each `var()` as the value it names (else its fallback) and each `light-dark()` as its light colour. */
export function settledSvg(svg: string): string {
	const drawn = svg.replace(NOTICE, "");
	if (!CALL.test(drawn)) return drawn;
	const defined = new Map<string, string>();
	// The first definition counts: a sheet gives the plain one before those for a dark scheme.
	const define = (css: string) => {
		for (const [, name, value] of css.matchAll(DEFINED)) if (!defined.has(name!)) defined.set(name!, value!.trim());
	};
	for (const [, , css] of drawn.matchAll(SHEET)) define(css!);
	for (const [tag] of drawn.matchAll(TAG))
		for (const [, , value] of tag.matchAll(PAINTED)) define(value!.slice(1, -1));
	return drawn
		.replace(TAG, (tag) => tag.replace(PAINTED, (_, name, value) => `${name}${settled(value, defined)}`))
		.replace(SHEET, (_, open, css, close) => `${open}${settled(css, defined)}${close}`);
}

/** `css` with its calls settled; one that names nothing, or isn't closed, stays as it is. */
function settled(css: string, defined: ReadonlyMap<string, string>, depth = 0): string {
	let done = "";
	let rest = css;
	for (let call = CALL.exec(rest); call !== null; call = CALL.exec(rest)) {
		const inside = call.index + call[0].length;
		const parts = argumentsAt(rest, inside);
		if (parts === undefined) break;
		const [first = "", ...others] = parts.values;
		const value =
			call[1]!.toLowerCase() === "light-dark"
				? first.trim()
				: (defined.get(first.trim()) ?? (others.length === 0 ? undefined : others.join(",").trim()));
		const written = rest.slice(call.index, parts.end);
		done += rest.slice(0, call.index);
		done += value === undefined || depth >= DEEPEST ? written : settled(value, defined, depth + 1);
		rest = rest.slice(parts.end);
	}
	return done + rest;
}

/** The arguments of the call whose brackets open before `from`, and where it ends; `undefined` if it never does. */
function argumentsAt(css: string, from: number): { readonly values: string[]; readonly end: number } | undefined {
	const values: string[] = [];
	let open = 0;
	let start = from;
	for (let at = from; at < css.length; at++) {
		const char = css[at];
		if (char === "(") open++;
		else if (char === ")" && open > 0) open--;
		else if (open === 0 && (char === "," || char === ")")) {
			values.push(css.slice(start, at));
			start = at + 1;
			if (char === ")") return { values, end: start };
		}
	}
	return undefined;
}
