// English strings for `rcarmo.plan`.

import { formatTime } from "@earendil-works/pi-roam/v1";
import { planPlugin } from "./plugin.ts";

const WHEN: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

export const messages = planPlugin.messages({
	en: {
		title: "Plan",
		commandOpenPane: "Open plan",
		loading: "Loading plan…",
		progress: (done: number, total: number, percent: number) => `${done} of ${total} done · ${percent}%`,
		progressLabel: "Steps done",
		empty: "No steps yet.",
		emptyHint: "Add one below, or ask the agent to plan its work.",
		updatedByAgent: (at: number) => `Updated by the agent, ${formatTime(at, WHEN)}`,
		updatedByPerson: (at: number) => `Edited, ${formatTime(at, WHEN)}`,
		reset: "Reset",
		resetTitle: "Reset this plan?",
		resetText: "The starter plan replaces it for everyone in the session.",
		statusPending: "Pending",
		statusInProgress: "In progress",
		statusCompleted: "Completed",
		setStatus: (step: string, now: string, next: string) => `${step}: ${now}. Mark as ${next}`,
		addStep: "Add a step",
		add: "Add",
		submitPlan: "Submit plan",
		continuePlan: "Continue",
		editMarkdown: "Edit Markdown",
		markdownLabel: "Plan as Markdown",
		save: "Save",
		cancel: "Cancel",
		conflict: "The plan changed while you were editing. Your draft is still here.",
		conflictOverwrite: "Save mine anyway",
		conflictDiscard: "Discard my draft",
		planChanged: "The plan changed in the meantime.",
		planFull: "The plan is too long. It can hold up to 64 KB.",
		stepGone: "That step was changed or removed in the meantime.",
		// The agent tools' Settings (`switchesPage`).
		toolsNote: "Agents keep the session's plan and follow the changes people make to it.",
		toolsHidden: "Disabled here: agents here and below get no plan tools.",
		toolRead: "Read the plan",
		toolGet: "Read the plan, by the name get",
		toolWrite: "Write the whole plan",
		toolSet: "Write the whole plan, by the name set",
		toolEdit: "Edit the plan's text",
		toolPatch: "Add, change and remove single steps",
		toolUpdate: "Replace all steps at once",
		// The tools' cards.
		cardReading: "Reading the plan",
		cardRead: "Read the plan",
		cardWriting: "Writing the plan",
		cardWrote: "Wrote the plan",
		cardChanging: "Changing the plan",
		cardChanged: "Changed the plan",
	},
});
