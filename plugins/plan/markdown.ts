// A plan's Markdown and its steps, pure. A step is a task list line outside a code block; every other line is kept as
// it is written.

import type { PlanStep, StepStatus } from "./contract.ts";

export type StepLine = { kind: "step"; indent: string; bullet: string; text: string; status: StepStatus };
export type PlanLine = StepLine | { readonly kind: "text"; readonly text: string };

export const MARKS: Record<StepStatus, string> = { pending: "[ ]", in_progress: "[-]", completed: "[x]" };

const STEP = /^(\s*)([-*+]|\d+[.)])\s+\[([ xX~-])\]\s+(\S.*)$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

function statusOf(mark: string): StepStatus {
	if (mark === " ") return "pending";
	return mark === "x" || mark === "X" ? "completed" : "in_progress";
}

/** One line of text: runs of white space, line breaks among them, are one space. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** `markdown`'s lines, its steps read. */
export function linesOf(markdown: string): PlanLine[] {
	let fence: string | undefined;
	return markdown.split(/\r\n?|\n/).map((raw): PlanLine => {
		const text = raw.trimEnd();
		const mark = FENCE.exec(text)?.[1];
		if (fence !== undefined) {
			// Closed by a fence of the same kind, at least as long.
			if (mark?.startsWith(fence)) fence = undefined;
			return { kind: "text", text };
		}
		if (mark !== undefined) {
			fence = mark;
			return { kind: "text", text };
		}
		const step = STEP.exec(text);
		if (step === null) return { kind: "text", text };
		return { kind: "step", indent: step[1]!, bullet: step[2]!, status: statusOf(step[3]!), text: oneLine(step[4]!) };
	});
}

/** `lines` as Markdown: each step as `- [ ] text` (its own bullet), no blank lines around, one line break at the end. */
export function markdownOf(lines: readonly PlanLine[]): string {
	const text = lines
		.map((line) =>
			line.kind === "step" ? `${line.indent}${line.bullet} ${MARKS[line.status]} ${line.text}` : line.text,
		)
		.join("\n")
		.replace(/^\n+|\n+$/g, "");
	return text === "" ? "" : `${text}\n`;
}

export const stepsOf = (lines: readonly PlanLine[]): StepLine[] => lines.filter((line) => line.kind === "step");

const HEADING = /^# /;

/** The plan's heading line, where it starts with one. */
export function headingOf(lines: readonly PlanLine[]): string | undefined {
	const first = lines.find((line) => line.text !== "");
	return first?.kind === "text" && HEADING.test(first.text) ? first.text : undefined;
}

const NOTE = /^\s*>\s?/;

/** `explanation` as the note a plan starts with. */
export const noteOf = (explanation: string): string =>
	explanation
		.split(/\r\n?|\n/)
		.map((line) => `> ${line.trim()}`.trimEnd())
		.join("\n");

/**
 * What `markdown` says as data: its steps, and the explanation before the first: the quoted note there, else the other
 * words but the heading.
 */
export function readPlan(markdown: string): { explanation: string; plan: PlanStep[] } {
	const lines = linesOf(markdown);
	const first = lines.findIndex((line) => line.kind === "step");
	const before = (first < 0 ? lines : lines.slice(0, first)).map(({ text }) => text);
	const quoted = before.filter((text) => NOTE.test(text)).map((text) => text.replace(NOTE, ""));
	const heading = headingOf(lines);
	const words = quoted.length > 0 ? quoted : before.filter((text) => text !== heading);
	return {
		explanation: words.join("\n").trim(),
		plan: stepsOf(lines).map(({ text, status }) => ({ step: text, status })),
	};
}
