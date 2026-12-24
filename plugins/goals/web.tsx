// The goals plugin on the page: a goal's title, icon, page and make form; the Goal pane beside a session with its
// command; the chip under the session's composer; and the turns' lines in the transcript.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type EntryRendererProps,
	entryRenderer,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { toolCards } from "./cards.ts";
import { GoalKind, GoalScreen, GoalTold, GoalTurn } from "./contract.ts";
import { GoalPane } from "./contract.web.ts";
import { GOAL_READ, GoalScreenView } from "./goal-card.tsx";
import { GoalMake } from "./goal-make.tsx";
import { GoalChip, GoalPaneCommands, GoalPaneView, OpenGoal } from "./goal-pane.tsx";
import styles from "./goals.module.css";
import { GoalsIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { goalsPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	toolCards(self);
	thingPage(self, GoalKind, {
		title: messages.message("kindTitle"),
		icon: GoalsIcon,
		views: [
			{
				id: GoalScreen,
				title: messages.message("view"),
				area: "main",
				component: GoalScreenView,
				read: GOAL_READ,
			},
		],
		make: { component: GoalMake },
	});
	command(self, OpenGoal);
	self.contribute(SessionParts, [
		sidePart({
			token: GoalPane,
			title: messages.message("paneTitle"),
			icon: GoalsIcon,
			component: GoalPaneView,
			commands: GoalPaneCommands,
		}),
	]);
	composerPart(self, { slot: "below", part: goalsPlugin.id("chip"), component: GoalChip });
	entryRenderer(self, GoalTurn, TurnLine);
	// The goal as the agent is told it: people have the pane.
	entryRenderer(self, GoalTold, () => null);
});

/** A goal's turn in the transcript: which one it is, where the input it gave the agent would stand. */
function TurnLine({ entry }: EntryRendererProps<{ readonly turn: number; readonly of: number }>) {
	const { t } = useMessages(messages);
	return (
		<p className={styles.turn} data-goal-turn={entry.data.turn}>
			<GoalsIcon size={16} />
			{t("turnOf", entry.data.turn, entry.data.of)}
		</p>
	);
}
