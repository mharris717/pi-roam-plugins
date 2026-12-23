// English strings for `rcarmo.subscriptions`.

import { subscriptionsPlugin } from "./plugin.ts";

export const messages = subscriptionsPlugin.messages({
	en: {
		title: "Subscriptions",
		sectionLead:
			"Owner-only subscription window, pacing, and prepaid credit meters adapted from Kintsugi and PiClaw.",
		railShowLabel: "Show subscriptions in the sidebar",
		railShowDescription: "Pin a fixed subscription meter pane at the bottom of the Coding sidebar above the footer.",
		commandOpenPane: "Open subscriptions pane",
		commandToggleSidebar: "Toggle sidebar subscriptions",
		commandOpenSettings: "Open subscriptions settings…",
		refreshLabel: "Refresh subscriptions",
		openPaneLabel: "Open in split pane",
		showSidebarPane: "Show in sidebar",
		hideSidebarPane: "Hide in sidebar",
		checking: "Checking…",
		checkingAccounts: "Checking connected accounts…",
		unavailable: "Unavailable",
		couldNotCheck: "Could not check subscriptions.",
		noAccounts: "No supported subscription or credit accounts connected.",
		legendPrefix: "Coloured gap:",
		legendAhead: "ahead of pace",
		legendBehind: "behind pace",
		unusedLimits: (count: number) => `Unused limits (${count})`,
		otherAllowances: "Other reported allowances",
		noMetered: "No metered usage reported.",
		usedLabel: "Used",
		elapsedLabel: "Elapsed",
		resetsLabel: "Resets",
		forecastLabel: "Forecast",
		availableCreditLabel: "Available",
		monthSpendLabel: "This month",
	},
});
