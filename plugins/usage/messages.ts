// English strings for `rcarmo.usage` (sentence case per Pi Roam `docs/names.md`).

import { usagePlugin } from "./plugin.ts";

export const messages = usagePlugin.messages({
	en: {
		title: "Usage",
		commandOpen: "Open usage",
		lead: "Tokens and API-equivalent cost of every session on this Pi. Subscriptions may bill differently.",
		ownerOnly: "Only the Pi owner can see usage.",
		loading: "Loading usage…",
		rangeLabel: "Period",
		range7d: "7 days",
		range30d: "30 days",
		rangeMonth: "This month",
		rangeAll: "All time",
		emptyTitle: "No usage in this period",
		emptyBody: "Usage appears here a moment after an agent answers.",

		budgetHeading: "Budget burn",
		budgetSpentOf: (spent: string, budget: string) => `${spent} of ${budget} this month`,
		budgetSpent: (spent: string) => `${spent} this month`,
		budgetProjected: (amount: string) => `${amount} projected by the end of the month`,
		budgetOver: "Over budget",
		budgetOverSoon: "On course to go over budget",
		budgetWithin: "Within budget",
		budgetInputLabel: "Monthly budget (USD)",
		budgetPlaceholder: "No budget",
		budgetSave: "Save budget",
		budgetInvalid: "Enter an amount from 0.01 to 1,000,000, or leave it empty for no budget.",
		burnChartLabel: "Spend so far this month, by day",
		budgetLine: (amount: string) => `Budget ${amount}`,
		budgetName: "Budget",
		spentSoFar: "Spent so far",
		spentThatDay: "Spent that day",

		cost: "Cost",
		tokens: "Tokens",
		output: "Output",
		prompt: "Prompt",
		cacheHit: "Cache hit rate",
		cacheRead: "Cache read",
		cacheWrite: "Cache write",
		cacheNote: (read: string, prompt: string) => `${read} of ${prompt} prompt tokens`,
		outputNote: (reasoning: string) => `${reasoning} reasoning`,
		tokensNote: (prompt: string, output: string) => `${prompt} prompt, ${output} output`,
		undatedNote: (cost: string, tokens: string, since: string) =>
			`Includes ${cost} and ${tokens} tokens from before tracking started on ${since}. They have no date, so the chart leaves them out.`,

		dailyHeading: "Cost per day",
		monthlyHeading: "Cost per month",
		showFigures: "Show figures",
		day: "Day",
		month: "Month",

		providersHeading: "Providers and models",
		provider: "Provider",
		tools: "Tools",
		unknownProvider: "Removed provider",
		noPrice: "No price",

		workspacesHeading: "Workspaces",
		workspacesNote: "Each workspace includes everything below it.",
		workspace: "Workspace",
		unknownWorkspace: "Deleted workspace",
		sessionCount: "Sessions",

		sessionsHeading: "Most expensive sessions",
		session: "Session",
		unknownSession: "Deleted session",
	},
});
