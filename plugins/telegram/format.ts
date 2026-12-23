// An agent's Markdown as Telegram shows it: split into messages Telegram takes, each one as Telegram's small HTML, and
// the machine's files it links to. Telegram's HTML knows bold, italic, strikethrough, code, quotes and web links; a
// heading becomes bold and a list keeps its marks as text. What this misreads stays as it was written, and a message
// Telegram can't parse goes out as plain text (`deliver.ts`).

import { MAX_TEXT } from "./bot-api.ts";

/** A line opening or closing a fenced block: its fence and the language after it. */
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;

/**
 * `markdown` in pieces of at most `max` UTF-16 units, cut between lines where it can be; a fenced block cut in two is
 * closed in the first piece and opened again in the next. No piece is blank.
 */
export function chunksOf(markdown: string, max = MAX_TEXT): string[] {
	const chunks: string[] = [];
	let lines: string[] = [];
	let size = 0;
	let fence: { readonly mark: string; readonly line: string } | undefined;
	const flush = () => {
		// Only the fence it opened again with: nothing to say yet.
		if (lines.length > (fence === undefined ? 0 : 1)) {
			const chunk = [...lines, ...(fence === undefined ? [] : [fence.mark])].join("\n");
			if (chunk.trim() !== "") chunks.push(chunk);
		}
		lines = fence === undefined ? [] : [fence.line];
		size = fence === undefined ? 0 : fence.line.length + 1;
	};
	for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
		const mark = FENCE.exec(line);
		// Room for the closing fence and its line break.
		const spare = (fence?.mark.length ?? mark?.[1]?.length ?? 0) + 1;
		for (const part of cut(line, max - spare - (fence === undefined ? 0 : fence.line.length + 1))) {
			if (size + part.length + 1 + spare > max) flush();
			lines.push(part);
			size += part.length + 1;
		}
		if (mark === null) continue;
		if (fence === undefined) fence = { mark: mark[1]!, line: line.length > 80 ? mark[1]! : line };
		else if (mark[1]!.startsWith(fence.mark) && mark[2] === "") fence = undefined;
	}
	const last = lines.join("\n");
	if (last.trim() !== "" && last !== fence?.line) chunks.push(fence === undefined ? last : `${last}\n${fence.mark}`);
	return chunks;
}

/** `line` in parts of at most `max` units, at a space where there is one, never inside a surrogate pair. */
function cut(line: string, max: number): string[] {
	const parts: string[] = [];
	let rest = line;
	while (rest.length > max) {
		const space = rest.lastIndexOf(" ", max);
		let at = space > max / 2 ? space : max;
		if (/[\uD800-\uDBFF]/.test(rest[at - 1]!)) at--;
		parts.push(rest.slice(0, at));
		rest = rest.slice(at === space ? at + 1 : at);
	}
	return [...parts, rest];
}

/** `markdown` as Telegram's HTML (see the file's head). */
export function htmlOf(markdown: string): string {
	const out: string[] = [];
	let quote: string[] = [];
	let code: { readonly mark: string; readonly language: string; readonly lines: string[] } | undefined;
	const endQuote = () => {
		if (quote.length > 0) out.push(`<blockquote>${quote.join("\n")}</blockquote>`);
		quote = [];
	};
	const endCode = () => {
		if (code === undefined) return;
		const text = escaped(code.lines.join("\n"));
		out.push(
			code.language === ""
				? `<pre>${text}</pre>`
				: `<pre><code class="language-${escaped(code.language)}">${text}</code></pre>`,
		);
		code = undefined;
	};
	for (const line of markdown.split("\n")) {
		const mark = FENCE.exec(line);
		if (code !== undefined) {
			if (mark?.[1]?.startsWith(code.mark) && mark[2] === "") endCode();
			else code.lines.push(line);
			continue;
		}
		const quoted = /^ {0,3}> ?(.*)$/.exec(line);
		if (quoted !== null) {
			quote.push(inline(quoted[1]!));
			continue;
		}
		endQuote();
		if (mark !== null) {
			code = { mark: mark[1]!, language: mark[2]!, lines: [] };
			continue;
		}
		const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*$/.exec(line);
		if (heading !== null) {
			// Bold already: a heading's own bold would nest in itself.
			out.push(`<b>${inline(heading[1]!.replaceAll("**", ""))}</b>`);
			continue;
		}
		const item = /^(\s*)[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/.exec(line);
		if (item !== null) {
			const sign = item[2] === undefined ? "•" : item[2] === " " ? "☐" : "☑";
			out.push(`${item[1]}${sign} ${inline(item[3]!)}`);
			continue;
		}
		out.push(inline(line));
	}
	endCode();
	endQuote();
	return out.join("\n");
}

/** A line's inline marks as HTML: what is code or a link is set aside first, so no mark inside either is read. */
function inline(line: string): string {
	const kept: string[] = [];
	const keep = (html: string) => `\uE000${kept.push(html) - 1}\uE001`;
	const text = line
		.replace(/[\uE000\uE001]/g, "")
		.replace(/(`+)(.+?)\1(?!`)/g, (_all, _ticks, code: string) => keep(`<code>${escaped(code)}</code>`))
		.replace(LINK, (_all, image: string, label: string, target: string) => {
			const address = bare(target);
			const words = label === "" ? (image === "" ? address : "image") : label;
			return /^(https?|tg|mailto):/i.test(address)
				? keep(`<a href="${escaped(address)}">${escaped(words)}</a>`)
				: words;
		});
	const html = escaped(text)
		.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<b>$1</b>")
		.replace(/(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, "<b>$1</b>")
		.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<s>$1</s>")
		.replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\p{L}\p{N}*])/gu, "<i>$1</i>")
		.replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\p{L}\p{N}_])/gu, "<i>$1</i>");
	return html.replace(/\uE000(\d+)\uE001/g, (_all, at: string) => kept[Number(at)]!);
}

/** A Markdown link or image: its `!`, its words, its target (in angle brackets or without spaces) and a title. */
const LINK = /(!?)\[([^\]]*)\]\((<[^>]+>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+"[^"]*")?\)/g;

/** A link's target without its angle brackets. */
function bare(target: string): string {
	return target.startsWith("<") ? target.slice(1, -1) : target;
}

function escaped(text: string): string {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/**
 * The paths `markdown` links to or shows as images, outside code, each once in order: every target that is no address
 * of another scheme and no place in the page. A path's `file:` scheme, percent signs and line number (`:12`) are taken
 * off.
 */
export function filesIn(markdown: string): string[] {
	const found = new Set<string>();
	let fence: string | undefined;
	for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
		const mark = FENCE.exec(line);
		if (mark !== null) {
			if (fence === undefined) fence = mark[1]!;
			else if (mark[1]!.startsWith(fence) && mark[2] === "") fence = undefined;
			continue;
		}
		if (fence !== undefined) continue;
		for (const [, , , target] of line.replace(/(`+)(.+?)\1(?!`)/g, "").matchAll(LINK)) {
			const path = pathOf(bare(target!));
			if (path !== undefined) found.add(path);
		}
	}
	return [...found];
}

function pathOf(target: string): string | undefined {
	const local = target.replace(/^file:\/\/(?:localhost)?(?=\/)/i, "");
	// Two letters at least: `C:\` is a drive.
	if (local === "" || local.startsWith("#") || /^[a-z][a-z0-9+.-]+:/i.test(local) || local.startsWith("//"))
		return undefined;
	const path = local.replace(/#.*$/, "").replace(/(?<=\.\w+)(:\d+){1,2}$/, "");
	try {
		return decodeURIComponent(path);
	} catch {
		return path;
	}
}
