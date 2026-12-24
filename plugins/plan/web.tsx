// Web facet for `rcarmo.plan`: the session's Plan side pane and its command, the plan tools' Settings and their cards.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, type Command, command, useCommand } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
	entryRenderer,
	SessionParts,
	type SideCommandsProps,
	sidePart,
	type ToolCard,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { PLAN_SWITCHES, type PlanTool, PlanToolsKind } from "./contract.ts";
import { PlanPane } from "./contract.web.ts";
import { PlanIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { PlanTold } from "./plan-entry.ts";
import { PlanSidePane } from "./plan-pane.tsx";
import { planPlugin } from "./plugin.ts";
import { planTool } from "./tool-names.ts";

const OpenPlanCommand: Command = {
	id: planPlugin.id("open-pane"),
	title: messages.message("commandOpenPane"),
	icon: PlanIcon,
};

/** Each tool's words while it runs and after. */
const CARDS: Record<PlanTool, ToolCard> = {
	read: card("read", "cardReading", "cardRead"),
	get: card("read", "cardReading", "cardRead"),
	write: card("edit", "cardWriting", "cardWrote"),
	set: card("edit", "cardWriting", "cardWrote"),
	edit: card("edit", "cardChanging", "cardChanged"),
	patch: card("edit", "cardChanging", "cardChanged"),
	update: card("edit", "cardWriting", "cardWrote"),
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: PlanPane,
			title: messages.message("title"),
			icon: PlanIcon,
			component: PlanSidePane,
			commands: PlanCommands,
		}),
	]);
	command(self, OpenPlanCommand);
	switchesPage(self, PlanToolsKind, {
		makeRow: CheckRow,
		title: messages.message("title"),
		icon: PlanIcon,
		switches: PLAN_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			read: { label: messages.message("toolRead") },
			get: { label: messages.message("toolGet") },
			write: { label: messages.message("toolWrite") },
			set: { label: messages.message("toolSet") },
			edit: { label: messages.message("toolEdit") },
			patch: { label: messages.message("toolPatch") },
			update: { label: messages.message("toolUpdate") },
		},
	});
	// The plan as the agent is told it: people have the pane.
	entryRenderer(self, PlanTold, () => null);
	for (const tool of PLAN_SWITCHES) toolCard(self, planTool(tool), CARDS[tool]);
});

function PlanCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(OpenPlanCommand, () => open());
	return null;
}

function card(
	kind: "read" | "edit",
	running: "cardReading" | "cardWriting" | "cardChanging",
	done: "cardRead" | "cardWrote" | "cardChanged",
): ToolCard {
	return {
		running: () => ({ kind, verb: messages.message(running) }),
		describe: () => ({ kind, verb: messages.message(done) }),
	};
}
