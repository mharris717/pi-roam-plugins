// Notes as text: a file's revision, its passages with exact lines, the ids that name them, and which paths a note may
// have. Pure: no file is touched here.

import { createHash } from "node:crypto";

/** The most lines and characters one passage has, unless a single line is longer. */
const PASSAGE_LINES = 60;
const PASSAGE_CHARS = 2_400;

/** The index file a Dream keeps, and the folders it keeps beside the notes. */
export const INDEX_FILE = "MEMORY.md";
export const JOURNAL_FOLDER = "journal";
/** Hidden, so its Markdown is never a note. */
export const DREAM_FOLDER = ".dream";

export interface Chunk {
	/** 1-based, inclusive. */
	readonly startLine: number;
	readonly endLine: number;
	/** The nearest headings above and in the passage, for ranking. */
	readonly heading: string;
	readonly text: string;
}

/** The revision of a file's text: its sha256. */
export function revisionOf(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/** A file's lines. A last line without text after the final newline is none. */
export function linesOf(text: string): string[] {
	const lines = text.split(/\r\n|\n|\r/);
	if (lines.at(-1) === "") lines.pop();
	return lines;
}

/** The heading a line is, outside code. */
function headingOf(line: string): { readonly level: number; readonly text: string } | undefined {
	const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
	return match === null ? undefined : { level: match[1]!.length, text: match[2] ?? "" };
}

/**
 * The passages of a note: a new one at each heading outside a code block, and where one grows past its bound. Every line
 * with text is in exactly one; blank lines at a passage's ends are left out.
 */
export function chunksOf(text: string): Chunk[] {
	const lines = linesOf(text);
	const chunks: Chunk[] = [];
	/** The headings above the current line, by level. */
	const above: (string | undefined)[] = [];
	let fence: string | undefined;
	let start = 0;
	let chars = 0;
	let heading = "";
	const flush = (end: number) => {
		let from = start;
		let to = end;
		while (from < to && lines[from]!.trim() === "") from++;
		while (to > from && lines[to - 1]!.trim() === "") to--;
		if (from < to) {
			chunks.push({ startLine: from + 1, endLine: to, heading, text: lines.slice(from, to).join("\n") });
		}
		start = end;
		chars = 0;
	};
	for (const [at, line] of lines.entries()) {
		const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (mark !== null) {
			const [, ticks, rest] = mark as unknown as [string, string, string];
			if (fence === undefined) fence = ticks;
			else if (ticks[0] === fence[0] && ticks.length >= fence.length && rest.trim() === "") fence = undefined;
		}
		const found = fence === undefined && mark === null ? headingOf(line) : undefined;
		if (found !== undefined) {
			flush(at);
			above.length = found.level - 1;
			above[found.level - 1] = found.text;
			heading = above.filter((part) => part !== undefined && part !== "").join(" / ");
		} else if (at > start && (at - start >= PASSAGE_LINES || chars + line.length > PASSAGE_CHARS)) {
			flush(at);
		}
		chars += line.length + 1;
	}
	flush(lines.length);
	return chunks;
}

export interface ChunkRef {
	readonly path: string;
	readonly startLine: number;
	readonly endLine: number;
	/** The first 16 characters of the file's revision. */
	readonly revision: string;
}

/** A passage's id. It names its lines and its file's revision itself, so it still tells a changed file after a rebuild. */
export function chunkIdOf(
	path: string,
	revision: string,
	{ startLine, endLine }: Omit<Chunk, "heading" | "text">,
): string {
	return `${path}:${startLine}-${endLine}@${revision.slice(0, 16)}`;
}

/** What a passage's id names; none for a text that is no id or names no note's path. */
export function parseChunkId(chunkId: string): ChunkRef | undefined {
	const match = /^(.+):([1-9]\d{0,8})-([1-9]\d{0,8})@([0-9a-f]{16})$/s.exec(chunkId);
	if (match === null) return undefined;
	const [, path, start, end, revision] = match as unknown as [string, string, string, string, string];
	const startLine = Number(start);
	const endLine = Number(end);
	if (endLine < startLine || !isNotePath(path)) return undefined;
	return { path, startLine, endLine, revision };
}

/** Whether a name is Markdown. */
export function isMarkdown(name: string): boolean {
	return /\.(?:md|markdown)$/i.test(name);
}

/** The longest file name most machines take. */
const MAX_NAME_BYTES = 255;

/**
 * Whether `path` is one a note in the folder can have: relative with `/`, no step up, no hidden part, no control
 * character, and Markdown.
 */
export function isNotePath(path: string): boolean {
	if (path.length > 1_000 || !isMarkdown(path)) return false;
	return path.split("/").every((part) => {
		if (part === "" || part.startsWith(".") || Buffer.byteLength(part) > MAX_NAME_BYTES) return false;
		// Also what Windows reads as a separator or a drive.
		return !/[\\:\p{Cc}]/u.test(part);
	});
}

/** The first heading's text, else the first line with text, for a list of notes. */
export function titleOf(text: string): string {
	let first = "";
	for (const line of linesOf(text)) {
		const heading = headingOf(line);
		if (heading !== undefined && heading.text !== "") return cutTo(heading.text, 120);
		if (first === "" && line.trim() !== "") first = line.trim();
	}
	return cutTo(first, 120);
}

/** The most characters of a note's gist: one line of a list. */
const MAX_GIST = 140;

/** The first line of a note's own words, below its title, without its Markdown marks; empty when it has none. */
export function gistOf(text: string): string {
	let fenced = false;
	for (const line of linesOf(text)) {
		const bare = line.trim();
		if (/^(```|~~~)/.test(bare)) fenced = !fenced;
		else if (!fenced && bare !== "" && headingOf(line) === undefined && !/^(<!--|---|===|[|]|\w+:\s*$)/.test(bare)) {
			const words = bare
				.replace(/^(?:[-*+>]|\d+[.)])\s+/, "")
				// A link would lead elsewhere from the list's own folder: its words stay.
				.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
				.replace(/\s+/g, " ")
				.trim();
			return words.length > MAX_GIST ? `${cutTo(words, MAX_GIST - 1).trimEnd()}…` : words;
		}
	}
	return "";
}

/** The start of `text`, at most `max` characters, never half a character. */
export function cutTo(text: string, max: number): string {
	if (text.length <= max) return text;
	const last = text.charCodeAt(max - 1);
	return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}
