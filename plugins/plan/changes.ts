// The rules of a plan's changes, pure: `changed` makes one, whole or not at all. Whatever wrote it, a plan comes out
// normalized (`markdownOf`) with at most one step in progress.

import { invalid } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PLAN, PLAN_BYTES_MAX, type Plan, type PlanChange, type PlanEdit, type PlanPatch } from "./contract.ts";
import {
	headingOf,
	linesOf,
	markdownOf,
	noteOf,
	oneLine,
	type PlanLine,
	readPlan,
	type StepLine,
	stepsOf,
} from "./markdown.ts";
import { messages } from "./messages.ts";

/** A plan as stored. */
export type StoredPlan = Pick<Plan, "revision" | "markdown" | "updated">;

export const NEW_PLAN: StoredPlan = { revision: 0, markdown: DEFAULT_PLAN, updated: null };

export const planOf = ({ revision, markdown, updated }: StoredPlan): Plan => ({
	revision,
	markdown,
	...readPlan(markdown),
	updated,
});

const refused = (why: string, message?: Parameters<typeof invalid>[2]) =>
	invalid("args", `plan: ${why} (nothing was changed)`, message);

/** `from` with `change` made (`updated`: when and by whom); `from` itself when that changes nothing. */
export function changed(from: StoredPlan, change: PlanChange, updated: StoredPlan["updated"]): StoredPlan {
	if (change.revision !== undefined && change.revision !== from.revision) {
		throw refused(`the plan is at revision ${from.revision}, not ${change.revision}: read it again`, {
			message: messages.message("planChanged"),
		});
	}
	const { lines, marked } = made(from, change);
	const steps = stepsOf(lines);
	oneInProgress(steps, marked, from);
	const markdown = markdownOf(lines);
	if (new TextEncoder().encode(markdown).length > PLAN_BYTES_MAX) {
		throw refused(`a plan holds at most ${PLAN_BYTES_MAX / 1024} KiB`, { message: messages.message("planFull") });
	}
	return markdown === from.markdown ? from : { revision: from.revision + 1, markdown, updated };
}

/** A change's lines, and the step it put in progress when it says which. */
type Made = { readonly lines: PlanLine[]; readonly marked?: StepLine | undefined };

function made(from: StoredPlan, change: PlanChange): Made {
	switch (change.kind) {
		case "patch":
			return patched(linesOf(from.markdown), change.patches);
		case "update": {
			// The heading stays: `read` gives it in the Markdown alone, so leaving it out says nothing about it.
			const heading = headingOf(linesOf(from.markdown));
			const explanation = change.explanation?.trim() ?? "";
			const steps = change.plan.map(
				({ step, status }): StepLine => ({ kind: "step", indent: "", bullet: "-", text: stepText(step), status }),
			);
			return {
				lines: [
					...(heading === undefined ? [] : linesOf(`${heading}\n`)),
					...(explanation === "" ? [] : linesOf(`${noteOf(explanation)}\n`)),
					...steps,
				],
			};
		}
		case "edit":
			return { lines: linesOf(edited(from.markdown, change.edits)) };
		case "write":
			return { lines: linesOf(change.markdown) };
	}
}

/**
 * Leaves one step of `steps` in progress: `marked` when the change named it, else the first that wasn't in progress in
 * `from`, else the first. The others are pending again.
 */
function oneInProgress(steps: readonly StepLine[], marked: StepLine | undefined, from: StoredPlan): void {
	const doing = steps.filter(({ status }) => status === "in_progress");
	if (doing.length < 2) return;
	const before = new Set(
		readPlan(from.markdown)
			.plan.filter(({ status }) => status === "in_progress")
			.map(({ step }) => step),
	);
	const kept = marked !== undefined && doing.includes(marked) ? marked : doing.find(({ text }) => !before.has(text));
	for (const step of doing) if (step !== (kept ?? doing[0])) step.status = "pending";
}

function stepText(text: string): string {
	const line = oneLine(text);
	if (line === "") throw refused("a step needs some text");
	return line;
}

/** `lines` with every patch made in order. An `index` counts the steps as they were before the first of them. */
function patched(lines: PlanLine[], patches: readonly PlanPatch[]): Made {
	const numbered = stepsOf(lines);
	let marked: StepLine | undefined;

	const at = (index: number): StepLine => {
		const step = numbered[index - 1];
		if (step === undefined || !lines.includes(step)) throw gone(`no step ${index}`);
		return step;
	};
	/** The one step with text `match`; else the one with `match` in its text, in any case. */
	const matching = (match: string): StepLine => {
		const text = oneLine(match);
		const steps = stepsOf(lines);
		const same = steps.filter((step) => step.text === text);
		const found =
			same.length > 0 ? same : steps.filter((step) => step.text.toLowerCase().includes(text.toLowerCase()));
		if (found.length === 0) throw gone(`no step matches "${text}"`);
		if (found.length > 1) throw refused(`${found.length} steps match "${text}": name one by its index`);
		return found[0]!;
	};
	const named = (index: number | undefined, match: string | undefined): StepLine => {
		if (index === undefined && match === undefined) throw refused("name the step by `index` or `match`");
		if (index === undefined) return matching(match!);
		if (match === undefined) return at(index);
		// Both: the step there while it still has that text, else wherever that text is now.
		const there = numbered[index - 1];
		return there !== undefined && lines.includes(there) && there.text === oneLine(match) ? there : matching(match);
	};
	const neighbor = (to: number | string): StepLine => (typeof to === "number" ? at(to) : matching(to));

	for (const patch of patches) {
		switch (patch.operation) {
			case "add": {
				if ([patch.position, patch.before, patch.after].filter((where) => where !== undefined).length > 1) {
					throw refused("give one of `position`, `before` and `after`");
				}
				const steps = stepsOf(lines);
				const before = patch.before !== undefined ? neighbor(patch.before) : undefined;
				const after = patch.after !== undefined ? neighbor(patch.after) : undefined;
				const next = before ?? (patch.position === "start" ? steps[0] : undefined);
				const previous = next === undefined ? (after ?? steps.at(-1)) : undefined;
				// At the end it is a step of the plan's outermost list, not a part of the last step.
				const like = next ?? after ?? steps.findLast((step) => steps.every((other) => within(step, other)));
				const step: StepLine = {
					kind: "step",
					indent: like?.indent ?? "",
					bullet: like?.bullet ?? "-",
					text: stepText(patch.step),
					status: patch.status ?? "pending",
				};
				if (next !== undefined) lines.splice(lines.indexOf(next), 0, step);
				else if (previous !== undefined) lines.splice(endOf(lines, previous), 0, step);
				else {
					while (lines.at(-1)?.text === "") lines.pop();
					if (lines.length > 0) lines.push({ kind: "text", text: "" });
					lines.push(step);
					// An open code block takes in every line after it.
					if (stepsOf(linesOf(markdownOf(lines))).length === 0) throw refused("close the plan's code block first");
				}
				if (step.status === "in_progress") marked = step;
				break;
			}
			case "update": {
				if (patch.step === undefined && patch.status === undefined) throw refused("give a new `step` or `status`");
				const step = named(patch.index, patch.match);
				if (patch.step !== undefined) step.text = stepText(patch.step);
				if (patch.status !== undefined) step.status = patch.status;
				if (patch.status === "in_progress") marked = step;
				break;
			}
			case "remove": {
				const step = named(patch.index, patch.match);
				const start = lines.indexOf(step);
				lines.splice(start, endOf(lines, step) - start);
				break;
			}
		}
	}
	return { lines, marked };
}

/** Whether `step` is indented no further than `other`. */
const within = (step: StepLine, other: StepLine) => step.indent.length <= other.indent.length;

/** Where `step` ends in `lines`: after its own notes, the lines right below it that are indented further. */
function endOf(lines: readonly PlanLine[], step: StepLine): number {
	let end = lines.indexOf(step) + 1;
	while (end < lines.length) {
		const line = lines[end]!;
		if (line.kind === "step" || line.text === "" || line.text.search(/\S/) <= step.indent.length) break;
		end += 1;
	}
	return end;
}

const gone = (why: string) => refused(`${why}: read the plan again`, { message: messages.message("stepGone") });

/** `markdown` with `edits` made, each found in it as it was before any of them. */
function edited(markdown: string, edits: readonly PlanEdit[]): string {
	/** Where `text` is, there exactly once. */
	const only = (text: string) => {
		const start = markdown.indexOf(text);
		const said = JSON.stringify(text.length > 80 ? `${text.slice(0, 80)}…` : text);
		if (start < 0) throw refused(`${said} isn't in the plan's Markdown`);
		if (markdown.indexOf(text, start + 1) >= 0) {
			throw refused(`${said} is in the plan's Markdown more than once: give more of the text around it`);
		}
		return { start, end: start + text.length };
	};
	const ranges = edits.map((edit) => {
		if ("oldText" in edit) return { ...only(edit.oldText), text: "newText" in edit ? edit.newText : "" };
		if ("anchorText" in edit) {
			const { start, end } = only(edit.anchorText);
			const at = edit.operation === "insert_before" ? start : end;
			return { start: at, end: at, text: edit.text };
		}
		const at = edit.operation === "append" ? markdown.length : 0;
		return { start: at, end: at, text: `${edit.text}\n` };
	});
	// Stable, so edits at one place keep their order.
	ranges.sort((a, b) => a.start - b.start);
	let made = "";
	let done = 0;
	for (const { start, end, text } of ranges) {
		if (start < done) throw refused("two edits overlap");
		made += markdown.slice(done, start) + text;
		done = end;
	}
	return made + markdown.slice(done);
}
