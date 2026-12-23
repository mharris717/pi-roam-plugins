// The `plan` prompt section: the session's plan as the agent reads it. Pi Roam sends a section again only when its text
// changed, as a new entry after the conversation so far, so nothing the provider already cached is rewritten. The text
// depends on the plan's Markdown alone: no revision, no time.

import type { Plan } from "./contract.ts";

/** The most of a plan's Markdown a request carries, in characters. */
export const SECTION_MAX = 8_000;

/** Keeps a plan's words inside the section's `<plan>` tag. */
const inside = (text: string): string => text.replace(/<(?=\/?plan\b)/gi, "&lt;");

/** The section's text. An empty plan is said too, so the one shown before it no longer counts. */
export function planText({ markdown }: Pick<Plan, "markdown">): string {
	if (markdown === "") return "This session's plan is empty.";
	const cut = markdown.length > SECTION_MAX;
	return [
		"This session's plan now, which people here see and may change ([ ] pending, [-] in progress, [x] completed):",
		"",
		inside(cut ? markdown.slice(0, SECTION_MAX) : markdown.trimEnd()),
		...(cut ? ["[Cut here: the plan tools' read gives all of it.]"] : []),
	].join("\n");
}
