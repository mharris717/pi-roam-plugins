// An agent's Markdown as Telegram shows it: split into messages Telegram takes, each one as Telegram's small HTML, and
// the machine's files it links to. Telegram's HTML knows bold, italic, strikethrough, code, quotes and web links; a
// heading becomes bold, a list keeps its marks as text and a table is drawn in a fixed-width block. A line whose marks
// don't nest stays as it was written, and a message Telegram can't parse goes out as plain text (`outbound.ts`).
//
// An answer may hold anything, a line of a hundred thousand brackets too, and all of this runs on the server: what reads
// a whole line of an answer takes time in step with its length.

import { MAX_TEXT } from "./bot-api.ts";

/** A line opening or closing a fenced block: its fence and the language after it. */
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
/** The longest line that may be one. */
const MAX_FENCE = 200;

function fenceOf(line: string): RegExpExecArray | null {
	return line.length > MAX_FENCE ? null : FENCE.exec(line);
}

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
	for (const line of tablesDrawn(markdown.replace(/\r\n?/g, "\n").split("\n"))) {
		const mark = fenceOf(line);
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

/** The widest a table's column is padded to: a longer cell sticks out. */
const MAX_COLUMN = 40;

/** `lines` with each Markdown table outside a fenced block drawn as one, its columns lined up. */
function tablesDrawn(lines: readonly string[]): string[] {
	const out: string[] = [];
	let fence: string | undefined;
	for (let at = 0; at < lines.length; at++) {
		const line = lines[at]!;
		const mark = fenceOf(line);
		if (mark !== null) {
			if (fence === undefined) fence = mark[1]!;
			else if (mark[1]!.startsWith(fence) && mark[2] === "") fence = undefined;
		}
		const head = fence === undefined && isDivider(lines[at + 1]) ? cellsOf(line) : [];
		if (head.length === 0 || head.length !== cellsOf(lines[at + 1]!).length) {
			out.push(line);
			continue;
		}
		const rows = [head];
		for (at += 2; at < lines.length && lines[at]!.includes("|"); at++)
			rows.push(cellsOf(lines[at]!).slice(0, head.length));
		at--;
		const shown = rows.map((row) => row.map(wordsOf));
		const widths = head.map((_, column) =>
			Math.min(
				MAX_COLUMN,
				shown.reduce((widest, row) => Math.max(widest, widthOf(row[column] ?? "")), 1),
			),
		);
		const drawn = shown.map((row) =>
			row
				.map((cell, column) => cell + " ".repeat(Math.max(0, widths[column]! - widthOf(cell))))
				.join(" │ ")
				.trimEnd(),
		);
		out.push("~~~", drawn[0]!, widths.map((width) => "─".repeat(width)).join("─┼─"), ...drawn.slice(1), "~~~");
	}
	return out;
}

/** Whether `line` is what stands under a table's head: dashes in each cell, with colons for its sides. */
function isDivider(line: string | undefined): boolean {
	return line?.includes("|") === true && cellsOf(line).every((cell) => /^:?-+:?$/.test(cell));
}

/** The cells of a table's row, without the bars at its ends; a bar behind a backslash belongs to its cell. */
function cellsOf(line: string): string[] {
	const cells = line.trim().split(/(?<!\\)\|/);
	if (cells.length < 2) return [];
	if (cells[0] === "") cells.shift();
	if (cells.at(-1)?.trim() === "") cells.pop();
	return cells.map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/** A cell's words without their marks: a fixed-width block shows none. */
function wordsOf(cell: string): string {
	if (cell.length > MAX_TEXT) return cell;
	return inline(cell)
		.replace(/<[^>]*>/g, "")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&amp;", "&");
}

/** How many columns `text` takes in a fixed-width font: two for a wide character or an emoji. */
function widthOf(text: string): number {
	let width = 0;
	for (const character of text)
		width += /\p{M}|\u200d/u.test(character)
			? 0
			: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\uff01-\uff60]/u.test(
						character,
					)
				? 2
				: 1;
	return width;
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
		const mark = fenceOf(line);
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
		const heading = /^ {0,3}#{1,6}\s+(.*)$/.exec(line);
		if (heading !== null) {
			// Bold already: a heading's own bold would nest in itself.
			out.push(
				`<b>${inline(
					heading[1]!
						.trimEnd()
						.replace(/(?<![\s#])\s+#{1,6}$/, "")
						.replace(/\*{2,3}/g, ""),
				)}</b>`,
			);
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
	const text = escaped(
		codeOf(line.replace(/[\uE000\uE001]/g, ""))
			.map(({ code, text }) => (code ? keep(`<code>${escaped(text)}</code>`) : text))
			.join("")
			.replace(LINK, (_all, image: string, label: string, target: string) => {
				const address = bare(target);
				const words = label === "" ? (image === "" ? address : "image") : label;
				return /^(https?|tg|mailto):/i.test(address)
					? keep(`<a href="${escaped(address)}">${escaped(words)}</a>`)
					: words;
			}),
	);
	const marked = text
		.replace(/\*\*\*(?=[^\s*])(.+?)(?<=[^\s*])\*\*\*(?!\*)/g, "<b><i>$1</i></b>")
		.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*(?!\*)/g, "<b>$1</b>")
		.replace(/(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, "<b>$1</b>")
		.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<s>$1</s>")
		.replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\p{L}\p{N}*])/gu, "<i>$1</i>")
		.replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\p{L}\p{N}_])/gu, "<i>$1</i>");
	return (nested(marked) ? marked : text).replace(/\uE000(\d+)\uE001/g, (_all, at: string) => kept[Number(at)]!);
}

/** Whether every tag in `html` is closed inside the one it was opened in: Telegram refuses a message else. */
function nested(html: string): boolean {
	const open: string[] = [];
	for (const [, end, tag] of html.matchAll(/<(\/?)([bis])>/g)) {
		if (end === "") open.push(tag!);
		else if (open.pop() !== tag) return false;
	}
	return open.length === 0;
}

/** `line` in its code spans, without their backticks, and what is between them. */
function codeOf(line: string): { readonly code: boolean; readonly text: string }[] {
	const ticks = [...line.matchAll(/`+/g)];
	// The places of each length of backticks, last first: the next one that closes is at the end.
	const places = new Map<number, number[]>();
	for (const { 0: run, index } of ticks.toReversed()) {
		const same = places.get(run.length);
		if (same === undefined) places.set(run.length, [index]);
		else same.push(index);
	}
	const parts: { code: boolean; text: string }[] = [];
	let at = 0;
	for (const { 0: run, index } of ticks) {
		if (index < at) continue;
		const same = places.get(run.length)!;
		while (same.length > 0 && same.at(-1)! <= index) same.pop();
		const end = same.at(-1);
		if (end === undefined) continue;
		parts.push({ code: false, text: line.slice(at, index) });
		parts.push({ code: true, text: line.slice(index + run.length, end) });
		at = end + run.length;
	}
	return [...parts, { code: false, text: line.slice(at) }];
}

/**
 * A Markdown link or image: its `!`, its words, its target (in angle brackets or without spaces) and a title. Each part
 * has a longest length: a line of opening brackets would be read to its end from every one of them.
 */
const LINK =
	/(!?)\[([^\][]{0,500})\]\((<[^<>]{1,2000}>|[^\s()]{1,2000}(?:\([^\s()]{0,500}\)[^\s()]{0,500}){0,5})(?:\s{1,5}"[^"]{0,500}")?\)/g;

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
		const mark = fenceOf(line);
		if (mark !== null) {
			if (fence === undefined) fence = mark[1]!;
			else if (mark[1]!.startsWith(fence) && mark[2] === "") fence = undefined;
			continue;
		}
		if (fence !== undefined) continue;
		const words = codeOf(line)
			.map(({ code, text }) => (code ? "" : text))
			.join("");
		for (const [, , , target] of words.matchAll(LINK)) {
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
