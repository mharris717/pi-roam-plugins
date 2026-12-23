// Localized UI labels for `rcarmo.astgrep`.

import { formatNumber } from "@earendil-works/pi-roam/v1";
import { astgrepPlugin } from "./plugin.ts";

export const messages = astgrepPlugin.messages({
	en: {
		kindTitle: "AST-Grep",
		toolsNote: "Agents search, check and rewrite code by its syntax on the machine their session works on.",
		toolsHidden: "Disabled here: agents here and below get no AST-Grep tools.",
		toolSearch: "Search code by structure",
		toolScan: "Check code against rules",
		toolRewrite: "Rewrite matching code",
		toolRewriteLine: "Previews by default. Can change many files at once.",
		cardSearching: (pattern: string) => `Searching code for ${pattern}`,
		cardSearched: (pattern: string) => `Searched code for ${pattern}`,
		cardSearchingNothing: "Searching code",
		cardSearchedNothing: "Searched code",
		cardScanning: "Checking code against rules",
		cardScanned: "Checked code against rules",
		cardPreviewing: "Previewing a rewrite",
		cardPreviewed: "Previewed a rewrite",
		cardRewriting: "Rewriting code",
		cardRewrote: "Rewrote code",
		ranSearches: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Searched" : "searched"} code ${count === 1 ? "once" : `${formatNumber(count)} times`}`,
		ranScans: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Checked" : "checked"} code ${count === 1 ? "once" : `${formatNumber(count)} times`}`,
		ranRewrites: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Ran" : "ran"} ${count === 1 ? "a rewrite" : `${formatNumber(count)} rewrites`}`,
	},
	de: {
		kindTitle: "AST-Grep",
		toolsNote:
			"Agenten durchsuchen, prüfen und ändern Code anhand seiner Syntax auf dem Rechner, auf dem ihre Sitzung arbeitet.",
		toolsHidden: "Hier deaktiviert: Agenten hier und darunter erhalten keine AST-Grep-Werkzeuge.",
		toolSearch: "Code nach Struktur durchsuchen",
		toolScan: "Code anhand von Regeln prüfen",
		toolRewrite: "Passenden Code umschreiben",
		toolRewriteLine: "Zeigt standardmäßig nur eine Vorschau. Kann viele Dateien auf einmal ändern.",
		cardSearching: (pattern: string) => `Code wird nach ${pattern} durchsucht`,
		cardSearched: (pattern: string) => `Code nach ${pattern} durchsucht`,
		cardSearchingNothing: "Code wird durchsucht",
		cardSearchedNothing: "Code durchsucht",
		cardScanning: "Code wird anhand von Regeln geprüft",
		cardScanned: "Code anhand von Regeln geprüft",
		cardPreviewing: "Vorschau einer Umschreibung wird erstellt",
		cardPreviewed: "Vorschau einer Umschreibung erstellt",
		cardRewriting: "Code wird umgeschrieben",
		cardRewrote: "Code umgeschrieben",
		ranSearches: (count: number) => `Code ${count === 1 ? "einmal" : `${formatNumber(count)}-mal`} durchsucht`,
		ranScans: (count: number) => `Code ${count === 1 ? "einmal" : `${formatNumber(count)}-mal`} geprüft`,
		ranRewrites: (count: number) =>
			count === 1 ? "Eine Umschreibung ausgeführt" : `${formatNumber(count)} Umschreibungen ausgeführt`,
	},
});
