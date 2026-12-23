// Web facet for `rcarmo.usage`: the owner's Usage app and the command that opens it.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	type Command,
	command,
	homePath,
	navigate,
	pageHold,
	useCommand,
	useMe,
} from "@earendil-works/pi-roam/v1/web";
import { UsageAppView } from "./app.tsx";
import { UsageApp } from "./contract.ts";
import { UsageIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { usagePlugin } from "./plugin.ts";

export const OpenUsageCommand: Command = {
	id: usagePlugin.id("open"),
	title: messages.message("commandOpen"),
	icon: UsageIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	appView(self, {
		id: UsageApp,
		title: messages.message("title"),
		icon: UsageIcon,
		component: UsageAppView,
	});
	pageHold(self, UsagePageHold);
	command(self, OpenUsageCommand);
});

function UsagePageHold() {
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	useCommand(OpenUsageCommand, isOwner ? () => navigate(homePath([], UsageApp)) : undefined);
	return null;
}
