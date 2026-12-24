// Web facet for `rcarmo.usage`: the owner's Usage app, the Usage pane beside a session's transcript, the ledger tool's
// switch in Settings, and the commands that open them.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	CheckRow,
	type Command,
	command,
	homePath,
	navigate,
	pageHold,
	useCommand,
	useMe,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { SessionParts, type SideCommandsProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { UsageAppView } from "./app.tsx";
import { toolCards } from "./cards.ts";
import { LEDGER_SWITCHES, LedgerKind, UsageApp } from "./contract.ts";
import { UsagePane } from "./contract.web.ts";
import { UsageIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { UsagePaneView } from "./pane.tsx";
import { usagePlugin } from "./plugin.ts";

export const OpenUsageCommand: Command = {
	id: usagePlugin.id("open"),
	title: messages.message("commandOpen"),
	icon: UsageIcon,
};

export const OpenSessionUsageCommand: Command = {
	id: usagePlugin.id("open-pane"),
	title: messages.message("commandOpenPane"),
	icon: UsageIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	toolCards(self);
	appView(self, {
		id: UsageApp,
		title: messages.message("title"),
		icon: UsageIcon,
		component: UsageAppView,
	});
	pageHold(self, UsagePageHold);
	command(self, OpenUsageCommand);
	command(self, OpenSessionUsageCommand);
	self.contribute(SessionParts, [
		sidePart({
			token: UsagePane,
			title: messages.message("title"),
			icon: UsageIcon,
			component: UsagePaneView,
			commands: UsagePaneCommands,
		}),
	]);
	switchesPage(self, LedgerKind, {
		makeRow: CheckRow,
		title: messages.message("ledgerTitle"),
		icon: UsageIcon,
		switches: LEDGER_SWITCHES,
		note: messages.message("ledgerNote"),
		hiddenLine: messages.message("ledgerHidden"),
		labels: { read: { label: messages.message("ledgerRead") } },
	});
});

function UsagePaneCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(OpenSessionUsageCommand, () => open());
	return null;
}

function UsagePageHold() {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	useCommand(OpenUsageCommand, isOwner ? () => navigate(homePath([], UsageApp)) : undefined);
	return null;
}
