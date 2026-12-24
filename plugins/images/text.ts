// Where a step puts what it draws, and the SVG a `text` step draws its words with: the image engine's bundled fonts, so
// a label looks the same on every host.
import { parseColor } from "./frame.ts";

/** Where something sits on a picture, as compass points. */
export const GRAVITIES = [
	"center",
	"north",
	"south",
	"east",
	"west",
	"northeast",
	"northwest",
	"southeast",
	"southwest",
] as const;
export type Gravity = (typeof GRAVITIES)[number];

type Size = { readonly width: number; readonly height: number };

/** A share of what is left over, 0 to 1, left to right and top to bottom. */
function shares(gravity: Gravity): readonly [number, number] {
	const across = gravity.endsWith("west") ? 0 : gravity.endsWith("east") ? 1 : 0.5;
	const down = gravity.startsWith("north") ? 0 : gravity.startsWith("south") ? 1 : 0.5;
	return [across, down];
}

/** The top left of `over` on `under` at `gravity`. */
export function gravityPlace(under: Size, over: Size, gravity: Gravity): readonly [number, number] {
	const [across, down] = shares(gravity);
	return [Math.round((under.width - over.width) * across), Math.round((under.height - over.height) * down)];
}

/** What a `text` step says. */
export type Label = {
	readonly text: string;
	readonly size?: number;
	readonly color?: string;
	readonly outline?: string;
	readonly bold?: boolean;
	readonly gravity?: Gravity;
	readonly margin?: number;
};

const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

/** An SVG of `picture`'s size with the label at its place: a line per line of the text. */
export function textSvg(
	{ width, height }: Size,
	{
		text,
		size = 24,
		color = "white",
		outline,
		bold = false,
		gravity = "southeast",
		margin = Math.round(size / 2),
	}: Label,
): string {
	const [across, down] = shares(gravity);
	const lines = text.split(/\r?\n/);
	const step = size * 1.2;
	const block = lines.length * step;
	const x = margin + (width - margin * 2) * across;
	// The first baseline: a line's letters stand on it at about four fifths of its height.
	const y = margin + (height - margin * 2 - block) * down + size * 0.95;
	const stroke =
		outline === undefined
			? ""
			: ` ${paint("stroke", outline)} stroke-width="${Math.max(1, size / 8)}" stroke-linejoin="round" paint-order="stroke"`;
	const spans = lines.map((line, index) => {
		const words = line.replace(/[&<>]/g, (one) => ESCAPES[one]!).replace(CONTROL, "");
		return `<text x="${x}" y="${y + index * step}">${words}</text>`;
	});
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g font-family="sans-serif" ` +
		`font-size="${size}"${bold ? ' font-weight="bold"' : ""} text-anchor="${["start", "middle", "end"][across * 2]}" ` +
		`xml:space="preserve" ${paint("fill", color)}${stroke}>${spans.join("")}</g></svg>`
	);
}

/** Characters XML can't hold. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is removed.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

/** `color` as an SVG `fill` or `stroke`, its alpha beside it. */
function paint(name: "fill" | "stroke", color: string): string {
	const [red, green, blue, alpha] = parseColor(color);
	return `${name}="rgb(${red},${green},${blue})" ${name}-opacity="${alpha / 255}"`;
}

/** The generic font families as the bundled fonts' own names; any other draws in the default, DejaVu Sans. */
const FAMILIES: Readonly<Record<string, string>> = {
	serif: "DejaVu Serif",
	"ui-serif": "DejaVu Serif",
	monospace: "DejaVu Sans Mono",
	"ui-monospace": "DejaVu Sans Mono",
};

/**
 * An SVG whose `serif` and `monospace` text names the bundled fonts, in attributes, `style` attributes and sheets (resvg
 * reads no `font` shorthand). */
export function bundledFamilies(svg: string): string {
	// A whole entry of the list, in any case: `DejaVu Serif` and a quoted name are families of their own.
	const named = (value: string) =>
		value.replace(/(^|,)(\s*)([a-z-]+)(?=\s*(?:,|!|$))/gi, (whole, comma, space, family) => {
			const bundled = FAMILIES[family.toLowerCase()];
			return bundled === undefined ? whole : `${comma}${space}${bundled}`;
		});
	const declared = (css: string) =>
		css.replace(/(font-family\s*:)([^;}]*)/gi, (_, property, value) => `${property}${named(value)}`);
	const tagged = (tag: string) =>
		tag
			.replace(/(\sfont-family\s*=\s*)("[^"]*"|'[^']*')/g, (_, name, value) => `${name}${quoted(value, named)}`)
			.replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/g, (_, name, value) => `${name}${quoted(value, declared)}`);
	return (
		svg
			// Inside tags alone: words that look like an attribute are drawn as they are.
			.replace(/<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi, tagged)
			.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (_, open, css, close) => `${open}${declared(css)}${close}`)
	);
}

/** An attribute's `value`, quotes and all, with what they hold changed. */
const quoted = (value: string, change: (inner: string) => string) =>
	`${value[0]}${change(value.slice(1, -1))}${value[0]}`;
