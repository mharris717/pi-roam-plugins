// What resvg can't read in an SVG, settled before it draws: CSS's `var()` and `light-dark()`, which it takes for black,
// and draw.io's notice for viewers without HTML labels, which it would draw across the picture.

/** The attributes that hold colours or CSS. */
const PAINTED = /(\s(?:style|fill|stroke|color|stop-color|flood-color|lighting-color)\s*=\s*)("[^"]*"|'[^']*')/g;
const TAG = /<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
const SHEET = /(<style[^>]*>)([\s\S]*?)(<\/style>)/g;
const DEFINED = /(--[\w-]+)\s*:\s*([^;{}]*)/g;
const COMMENT = /\/\*[\s\S]*?\*\//g;
/** What a rule for a dark scheme starts with: `@media (prefers-color-scheme: dark)`, `.dark`, not `light-dark()`. */
const DARK = /(?<!light-)\bdark\b/i;
const CALL = /(?<![\w-])(var|light-dark)\(/i;

/**
 * An empty group a browser takes from its `switch`, so that nothing of the switch shows: draw.io writes one with "Text is
 * not SVG - cannot display" as the choice after it.
 */
const NOTICE = /<switch>\s*<g\s+requiredFeatures="[^"]*"\s*\/>(?:(?!<switch)[\s\S])*?<\/switch>/g;

/** How deep one value may name others. */
const DEEPEST = 32;
/** The longest a variable's value may get, in characters, and how much all values put in may add to a picture. */
const VALUE_MAX = 4_096;
const ADDED_MAX = 16 * 1024 * 1024;

/**
 * `svg` with each `var()` as the value it names (else its fallback) and each `light-dark()` as its light colour. A
 * variable has one value for the whole picture: its last definition outside the rules for a dark scheme.
 */
export function settledSvg(svg: string): string {
	const drawn = svg.replace(NOTICE, "");
	if (!CALL.test(drawn)) return drawn;
	const defined = new Map<string, string>();
	const define = (css: string) => {
		for (const [, name, value] of css.matchAll(DEFINED)) defined.set(name!, value!.trim());
	};
	for (const [, , css] of drawn.matchAll(SHEET)) define(lightRules(css!.replace(COMMENT, "")));
	for (const [tag] of drawn.matchAll(TAG))
		for (const [, , value] of tag.matchAll(PAINTED)) define(value!.slice(1, -1).replace(COMMENT, ""));
	const values = new Values(defined);
	return drawn
		.replace(TAG, (tag) => tag.replace(PAINTED, (_, name, value) => `${name}${values.settled(value)}`))
		.replace(SHEET, (_, open, css, close) => `${open}${values.settled(css)}${close}`);
}

/** `css` without its rules for a dark scheme. */
function lightRules(css: string): string {
	let kept = "";
	let from = 0;
	let dark = 0;
	for (let at = 0; at < css.length; at++) {
		const char = css[at];
		if (dark > 0) {
			if (char === "{") dark++;
			else if (char === "}" && --dark === 0) from = at + 1;
		} else if (char === "{") {
			const head = css.slice(from, at);
			if (DARK.test(head)) dark = 1;
			else kept += `${head}{`;
			from = at + 1;
		} else if (char === "}" || char === ";") {
			kept += css.slice(from, at + 1);
			from = at + 1;
		}
	}
	return dark > 0 ? kept : kept + css.slice(from);
}

/** The values of a picture's variables, each settled once, so that ones that name each other can't multiply. */
class Values {
	readonly #defined: ReadonlyMap<string, string>;
	/** By name; `undefined` for one that names itself or grows too long. */
	readonly #known = new Map<string, string | undefined>();
	#added = 0;

	constructor(defined: ReadonlyMap<string, string>) {
		this.#defined = defined;
	}

	/** `css` with its calls settled; one that names nothing, or isn't closed, stays as it is. */
	settled(css: string, depth = 0): string {
		let done = "";
		let rest = css;
		for (let call = CALL.exec(rest); call !== null; call = CALL.exec(rest)) {
			const parts = argumentsAt(rest, call.index + call[0].length);
			if (parts === undefined) break;
			const written = rest.slice(call.index, parts.end);
			const value = depth >= DEEPEST ? undefined : this.#called(call[1]!.toLowerCase(), parts.values, depth);
			done += rest.slice(0, call.index) + (value === undefined ? written : this.#within(value, written));
			rest = rest.slice(parts.end);
		}
		return done + rest;
	}

	#called(name: string, [first = "", ...others]: readonly string[], depth: number): string | undefined {
		if (name === "light-dark") return this.settled(first.trim(), depth + 1);
		const named = this.#variable(first.trim(), depth);
		if (named !== undefined || others.length === 0) return named;
		return this.settled(others.join(",").trim(), depth + 1);
	}

	#variable(name: string, depth: number): string | undefined {
		if (this.#known.has(name)) return this.#known.get(name);
		const defined = this.#defined.get(name);
		if (defined === undefined) return undefined;
		// While it is worked out, it names itself.
		this.#known.set(name, undefined);
		const value = this.settled(defined, depth + 1);
		if (value.length <= VALUE_MAX) this.#known.set(name, value);
		return this.#known.get(name);
	}

	/** `value`, or what was `written` once the picture has grown by all it may. */
	#within(value: string, written: string): string {
		const more = Math.max(0, value.length - written.length);
		if (this.#added + more > ADDED_MAX) return written;
		this.#added += more;
		return value;
	}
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
