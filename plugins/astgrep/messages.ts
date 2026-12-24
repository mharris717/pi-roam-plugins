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
		toolInspect: "Try patterns on sample code",
		toolInspectLine: "Shows how code is read, so agents write patterns that match.",
		cardSearching: (pattern: string) => `Searching code for ${pattern}`,
		cardSearched: (pattern: string) => `Searched code for ${pattern}`,
		cardSearchingNothing: "Searching code",
		cardSearchedNothing: "Searched code",
		cardScanning: "Checking code against rules",
		cardScanned: "Checked code against rules",
		cardPreviewing: "Previewing a rewrite",
		cardPreviewed: "Previewed a rewrite",
		cardPreviewingOf: (pattern: string) => `Previewing a rewrite of ${pattern}`,
		cardPreviewedOf: (pattern: string) => `Previewed a rewrite of ${pattern}`,
		cardRewriting: "Rewriting code",
		cardRewrote: "Rewrote code",
		cardRewritingOf: (pattern: string) => `Rewriting ${pattern}`,
		cardRewroteOf: (pattern: string) => `Rewrote ${pattern}`,
		cardInspecting: "Reading sample code",
		cardInspected: "Read sample code",
		cardInspectingOf: (pattern: string) => `Trying ${pattern} on sample code`,
		cardInspectedOf: (pattern: string) => `Tried ${pattern} on sample code`,
		cardInspectingRules: "Trying rules on sample code",
		cardInspectedRules: "Tried rules on sample code",
		ranSearches: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Searched" : "searched"} code ${count === 1 ? "once" : `${formatNumber(count)} times`}`,
		ranScans: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Checked" : "checked"} code ${count === 1 ? "once" : `${formatNumber(count)} times`}`,
		ranRewrites: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Ran" : "ran"} ${count === 1 ? "a rewrite" : `${formatNumber(count)} rewrites`}`,
		ranInspects: (count: number, place: "first" | "later") =>
			`${place === "first" ? "Read" : "read"} ${count === 1 ? "sample code" : `${formatNumber(count)} code samples`}`,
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
		toolInspect: "Muster an Beispielcode ausprobieren",
		toolInspectLine: "Zeigt, wie Code gelesen wird, damit Agenten passende Muster schreiben.",
		cardSearching: (pattern: string) => `Code wird nach ${pattern} durchsucht`,
		cardSearched: (pattern: string) => `Code nach ${pattern} durchsucht`,
		cardSearchingNothing: "Code wird durchsucht",
		cardSearchedNothing: "Code durchsucht",
		cardScanning: "Code wird anhand von Regeln geprüft",
		cardScanned: "Code anhand von Regeln geprüft",
		cardPreviewing: "Vorschau einer Umschreibung wird erstellt",
		cardPreviewed: "Vorschau einer Umschreibung erstellt",
		cardPreviewingOf: (pattern: string) => `Vorschau einer Umschreibung von ${pattern} wird erstellt`,
		cardPreviewedOf: (pattern: string) => `Vorschau einer Umschreibung von ${pattern} erstellt`,
		cardRewriting: "Code wird umgeschrieben",
		cardRewrote: "Code umgeschrieben",
		cardRewritingOf: (pattern: string) => `${pattern} wird umgeschrieben`,
		cardRewroteOf: (pattern: string) => `${pattern} umgeschrieben`,
		cardInspecting: "Beispielcode wird gelesen",
		cardInspected: "Beispielcode gelesen",
		cardInspectingOf: (pattern: string) => `${pattern} wird an Beispielcode ausprobiert`,
		cardInspectedOf: (pattern: string) => `${pattern} an Beispielcode ausprobiert`,
		cardInspectingRules: "Regeln werden an Beispielcode ausprobiert",
		cardInspectedRules: "Regeln an Beispielcode ausprobiert",
		ranSearches: (count: number) => `Code ${count === 1 ? "einmal" : `${formatNumber(count)}-mal`} durchsucht`,
		ranScans: (count: number) => `Code ${count === 1 ? "einmal" : `${formatNumber(count)}-mal`} geprüft`,
		ranRewrites: (count: number) =>
			count === 1 ? "Eine Umschreibung ausgeführt" : `${formatNumber(count)} Umschreibungen ausgeführt`,
		ranInspects: (count: number) =>
			count === 1 ? "Beispielcode gelesen" : `${formatNumber(count)} Codebeispiele gelesen`,
	},
});
