// English strings for `rcarmo.allowances`.

import { allowancesPlugin } from "./plugin.ts";

export const messages = allowancesPlugin.messages({
	en: {
		title: "Allowances",
		sectionLead:
			"Owner-only subscription window, pacing, and prepaid credit meters adapted from Kintsugi and PiClaw.",
		railShowLabel: "Show allowances in the sidebar",
		railShowDescription:
			"Pin a fixed allowance meter pane at the bottom of the Coding sidebar (and a compact gauge when collapsed).",
		commandOpenPane: "Open allowances pane",
		commandToggleSidebar: "Toggle sidebar allowances",
		commandOpenSettings: "Open allowances settings…",
		refreshLabel: "Refresh allowances",
		openPaneLabel: "Open in split pane",
		checking: "Checking…",
		checkingAccounts: "Checking connected accounts…",
		unavailable: "Unavailable",
		couldNotCheck: "Could not check allowances.",
		noAccounts: "No supported subscription or credit accounts connected.",
		legendPrefix: "Coloured gap:",
		legendAhead: "ahead of pace",
		legendBehind: "behind pace",
		unusedLimits: (count: number) => `Unused limits (${count})`,
		otherAllowances: "Other reported allowances",
		noMetered: "No metered allowance reported.",
	},
});
