// HTML mail as plain text: what a person and an agent read. Markup is never shown or run. A link keeps its address
// beside its words, so a link whose words name another site can be seen.

/** Elements whose content is never text. */
const HIDDEN = new Set(["script", "style", "head", "title", "template", "noscript", "svg"]);
/** Elements that start a new line. */
const BLOCK = new Set(
	"p div br hr tr table ul ol li h1 h2 h3 h4 h5 h6 blockquote section article header footer pre".split(" "),
);

const NAMED: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	copy: "©",
	reg: "®",
	trade: "™",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	bull: "•",
	middot: "·",
	euro: "€",
	pound: "£",
	laquo: "«",
	raquo: "»",
	zwnj: "",
	zwj: "",
	shy: "",
};

/** `text` with its character references decoded once. */
function decoded(text: string): string {
	return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (whole, dec, hex, name) => {
		if (name !== undefined) return NAMED[String(name).toLowerCase()] ?? whole;
		const code = dec === undefined ? Number.parseInt(hex, 16) : Number(dec);
		return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
	});
}

/** Where the tag starting at `start` ends (after its `>`, one in a quoted value skipped); the end when it never does. */
function tagEnd(html: string, start: number): number {
	let quote = "";
	for (let at = start + 1; at < html.length; at += 1) {
		const char = html[at]!;
		if (quote !== "") {
			if (char === quote) quote = "";
		} else if (char === '"' || char === "'") {
			quote = char;
		} else if (char === ">") {
			return at + 1;
		}
	}
	return html.length;
}

/** The address of an `<a …>` tag worth showing: a web or mail address, else `""`. */
function addressOf(tag: string): string {
	const found = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag.slice(0, 4_000));
	const address = decoded(found?.[1] ?? found?.[2] ?? found?.[3] ?? "").trim();
	return /^(?:https?|mailto):/i.test(address) ? address : "";
}

/** `html` as plain text, in one pass over it: whoever wrote it, its length is all it costs. */
export function htmlToText(html: string): string {
	// Lower-cased ASCII only, so positions in both stay the same.
	const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
	let out = "";
	let link: { readonly address: string; readonly from: number } | undefined;
	const closeLink = () => {
		if (link === undefined) return;
		const words = out.slice(link.from).trim();
		const { address } = link;
		link = undefined;
		if (address === "" || words === address || `mailto:${words}` === address) return;
		out += words === "" ? address : ` (${address})`;
	};
	let at = 0;
	while (at < html.length) {
		const open = html.indexOf("<", at);
		const text = html.slice(at, open === -1 ? html.length : open);
		out += decoded(text.replace(/\s+/g, " "));
		if (open === -1) break;
		if (html.startsWith("<!--", open)) {
			const end = html.indexOf("-->", open + 4);
			at = end === -1 ? html.length : end + 3;
			continue;
		}
		const name = /^<\/?([a-z][a-z0-9]*)/.exec(lower.slice(open, open + 32))?.[1];
		if (name === undefined && !/^<[!?/]/.test(lower.slice(open, open + 2))) {
			out += "<"; // a bare "<" in the text
			at = open + 1;
			continue;
		}
		at = tagEnd(html, open);
		if (name === undefined) continue;
		const closing = html[open + 1] === "/";
		if (!closing && HIDDEN.has(name)) {
			const end = lower.indexOf(`</${name}`, at);
			at = end === -1 ? html.length : tagEnd(html, end);
		} else if (name === "a") {
			closeLink();
			if (!closing) link = { address: addressOf(html.slice(open, at)), from: out.length };
		} else if (closing && (name === "td" || name === "th")) {
			out += "\t";
		} else if (BLOCK.has(name)) {
			// An item starts its own line, so its end adds none: a list is not spaced out.
			if (name !== "li") out += "\n";
			else if (!closing) out += "\n• ";
		}
	}
	closeLink();
	return out
		.split("\n")
		.map((line) => line.trim())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
