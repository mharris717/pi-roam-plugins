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
		describe: (call) => searchLabel(call, "cardSearched", "cardSearchedNothing"),
		running: (call) => searchLabel(call, "cardSearching", "cardSearchingNothing"),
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
				? { kind: "edit", verb: messages.message("cardRewrote") }
				: { kind: "search", verb: messages.message("cardPreviewed") },
		running: (call) =>
			applies(call)
				? { kind: "edit", verb: messages.message("cardRewriting") }
				: { kind: "search", verb: messages.message("cardPreviewing") },
		summary: (count, place) => ({ message: messages.message("ranRewrites", count, place), count }),
	});
	toolCard(self, INSPECT_TOOL, {
		describe: () => ({ kind: "search", verb: messages.message("cardInspected") }),
		running: () => ({ kind: "search", verb: messages.message("cardInspecting") }),
		summary: (count, place) => ({ message: messages.message("ranInspects", count, place), count }),
	});
});

/** A search's words, placing its pattern (the model's argument: a trust boundary); `nothing` for a call without one. */
function searchLabel(
	call: CardCall,
	verb: "cardSearched" | "cardSearching",
	nothing: "cardSearchedNothing" | "cardSearchingNothing",
): Label {
	const pattern = call.args.kind === "object" ? call.args.value.pattern : undefined;
	return typeof pattern === "string" && pattern !== ""
		? { kind: "search", verb: messages.message(verb, pattern), object: pattern }
		: { kind: "search", verb: messages.message(nothing) };
}

/** Whether a rewrite call writes files: only an explicit `dryRun: false` does. */
function applies(call: CardCall): boolean {
	return call.args.kind === "object" && call.args.value.dryRun === false;
}
