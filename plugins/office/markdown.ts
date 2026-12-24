// A document's content as Markdown for the agent: headings, lists, links, emphasis and tables; and a long text's parts.

import type { Block, Cell, Comment, Note, Paragraph, Run, Table } from "./model.ts";

/** `blocks` as Markdown. */
export function markdownOf(blocks: readonly Block[]): string {
	let text = "";
	let listed = false;
	for (const block of blocks) {
		if (block.kind === "page-break") continue;
		const written = block.kind === "table" ? tableMarkdown(block) : paragraphMarkdown(block);
		if (written.trim() === "") continue;
		const list = block.kind === "paragraph" && block.list !== undefined;
		text += text === "" ? written : `${listed && list ? "\n" : "\n\n"}${written}`;
		listed = list;
	}
	return text;
}

function paragraphMarkdown({ runs, heading, list }: Paragraph): string {
	const text = runs.map((run) => runMarkdown(run, heading !== undefined)).join("");
	if (text.trim() === "") return "";
	if (heading !== undefined) {
		const number = list === undefined || BULLET.test(list.marker) ? "" : `${list.marker} `;
		return `${"#".repeat(heading)} ${number}${text.trim().replace(/\s*\n\s*/g, " ")}`;
	}
	if (list === undefined) return text;
	const indent = "   ".repeat(list.level);
	return `${indent}${/^\d+\.$/.test(list.marker) ? list.marker : BULLET.test(list.marker) ? "-" : `- ${list.marker}`} ${text.replaceAll("\n", `\n${indent}  `)}`;
}

/** A marker that only marks: a sign, no number or letter. */
const BULLET = /^[^\p{L}\p{N}]+$/u;

function runMarkdown(run: Run, plain: boolean): string {
	if (run.picture !== undefined) return `[picture${run.picture.alt ? `: ${run.picture.alt}` : ""}]`;
	if (run.note !== undefined) return `[^${run.note}]`;
	if (run.text.trim() === "") return run.text;
	// Marks stand against the words, never against a space.
	const [, before = "", words = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text) ?? [];
	let text = words;
	if (run.strike) text = `~~${text}~~`;
	if (run.italic && !plain) text = `*${text}*`;
	if (run.bold && !plain) text = `**${text}**`;
	if (run.link !== undefined) text = `[${text}](${run.link})`;
	return `${before}${text}${after}`;
}

/** `table` as a Markdown table, its first row the head; a spanned cell is empty but for its first place. */
export function tableMarkdown({ rows, caption }: Table): string {
	const grid: string[][] = rows.map(() => []);
	for (const [at, row] of rows.entries()) {
		let column = 0;
		for (const cell of row) {
			while (grid[at]?.[column] !== undefined) column++;
			for (let down = 0; down < (cell.rows ?? 1); down++)
				for (let across = 0; across < (cell.columns ?? 1); across++) {
					const line = grid[at + down];
					if (line !== undefined) line[column + across] = down === 0 && across === 0 ? cellMarkdown(cell) : "";
				}
			column += cell.columns ?? 1;
		}
	}
	const table = gridMarkdown(grid);
	return caption === undefined ? table : `**${caption}**\n\n${table}`;
}

/** `rows` of texts as a Markdown table, the first its head. */
export function gridMarkdown(rows: readonly (readonly string[])[]): string {
	const width = Math.max(0, ...rows.map((row) => row.length));
	if (width === 0) return "";
	const lines = rows.map((row) => `| ${Array.from({ length: width }, (_, at) => row[at] ?? "").join(" | ")} |`);
	return [lines[0], `|${" --- |".repeat(width)}`, ...lines.slice(1)].join("\n");
}

function cellMarkdown({ blocks }: Cell): string {
	return cellText(markdownOf(blocks));
}

/** `text` in a table's cell: one line, its bars escaped. */
export function cellText(text: string): string {
	return text.trim().replaceAll("|", "\\|").replace(/\n+/g, "<br>");
}

/** `notes` and `comments` as the Markdown that follows a document's. */
export function notesMarkdown(notes: readonly Note[], comments: readonly Comment[]): string {
	const parts: string[] = [];
	if (notes.length > 0)
		parts.push(notes.map(({ label, blocks }) => `[^${label}]: ${markdownOf(blocks).trim()}`).join("\n"));
	if (comments.length > 0)
		parts.push(
			`## Comments\n\n${comments
				.map(({ author, text, on }) => `- ${author || "Someone"}${on === "" ? "" : ` on “${on}”`}: ${text}`)
				.join("\n")}`,
		);
	return parts.join("\n\n");
}

/** `text` cut into parts of at most `max` characters, at the ends of lines where it can. */
export function partsOf(text: string, max: number): string[] {
	const parts: string[] = [];
	let start = 0;
	while (text.length - start > max) {
		const line = text.lastIndexOf("\n", start + max);
		let end = line > start ? line : start + max;
		// Never between the two halves of a character.
		if (line <= start && /[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end--;
		parts.push(text.slice(start, end));
		start = line > start ? end + 1 : end;
	}
	parts.push(text.slice(start));
	return parts;
}
