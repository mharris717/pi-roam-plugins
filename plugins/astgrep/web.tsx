// Web facet for `rcarmo.astgrep`: the code tools' switches in Settings, and their calls' words in the transcript.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { CODE_SWITCHES, CodeToolsKind, INSPECT_TOOL, REWRITE_TOOL, SCAN_TOOL, SEARCH_TOOL } from "./contract.ts";
import { AstgrepIcon } from "./icon.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, CodeToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: AstgrepIcon,
		switches: CODE_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			search: { label: messages.message("toolSearch") },
			scan: { label: messages.message("toolScan") },
			rewrite: { label: messages.message("toolRewrite"), line: messages.message("toolRewriteLine") },
			inspect: { label: messages.message("toolInspect"), line: messages.message("toolInspectLine") },
		},
	});
	toolCard(self, SEARCH_TOOL, {
		describe: (call) => label(call, "search", "cardSearched", "cardSearchedNothing"),
		running: (call) => label(call, "search", "cardSearching", "cardSearchingNothing"),
		summary: (count, place) => ({ message: messages.message("ranSearches", count, place), count }),
	});
	toolCard(self, SCAN_TOOL, {
		describe: () => ({ kind: "search", verb: messages.message("cardScanned") }),
		running: () => ({ kind: "search", verb: messages.message("cardScanning") }),
		summary: (count, place) => ({ message: messages.message("ranScans", count, place), count }),
	});
	toolCard(self, REWRITE_TOOL, {
		describe: (call) =>
			applies(call)
				? label(call, "edit", "cardRewroteOf", "cardRewrote")
				: label(call, "search", "cardPreviewedOf", "cardPreviewed"),
		running: (call) =>
			applies(call)
				? label(call, "edit", "cardRewritingOf", "cardRewriting")
				: label(call, "search", "cardPreviewingOf", "cardPreviewing"),
		summary: (count, place) => ({ message: messages.message("ranRewrites", count, place), count }),
	});
	toolCard(self, INSPECT_TOOL, {
		describe: (call) =>
			label(call, "search", "cardInspectedOf", given(call, "rules") ? "cardInspectedRules" : "cardInspected"),
		running: (call) =>
			label(call, "search", "cardInspectingOf", given(call, "rules") ? "cardInspectingRules" : "cardInspecting"),
		summary: (count, place) => ({ message: messages.message("ranInspects", count, place), count }),
	});
});

/** The words that place a pattern, and those for a call without one. */
type PatternWords =
	| "cardSearched"
	| "cardSearching"
	| "cardPreviewedOf"
	| "cardPreviewingOf"
	| "cardRewroteOf"
	| "cardRewritingOf"
	| "cardInspectedOf"
	| "cardInspectingOf";
type PlainWords =
	| "cardSearchedNothing"
	| "cardSearchingNothing"
	| "cardPreviewed"
	| "cardPreviewing"
	| "cardRewrote"
	| "cardRewriting"
	| "cardInspected"
	| "cardInspecting"
	| "cardInspectedRules"
	| "cardInspectingRules";

/** A call's words, placing its pattern (the model's argument: a trust boundary); `plain` for a call without one. */
function label(call: CardCall, kind: "search" | "edit", verb: PatternWords, plain: PlainWords): Label {
	const pattern = given(call, "pattern");
	return pattern === undefined
		? { kind, verb: messages.message(plain) }
		: { kind, verb: messages.message(verb, pattern), object: pattern };
}

/** A text argument of a call, when it has one. */
function given(call: CardCall, name: "pattern" | "rules"): string | undefined {
	const value = call.args.kind === "object" ? call.args.value[name] : undefined;
	return typeof value === "string" && value !== "" ? value : undefined;
}

/** Whether a rewrite call writes files: only an explicit `dryRun: false` does. */
function applies(call: CardCall): boolean {
	return call.args.kind === "object" && call.args.value.dryRun === false;
}
