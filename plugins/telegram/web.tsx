// The Telegram plugin on the page: the bot kind's title, icon and Settings part, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { TelegramBot } from "./contract.ts";
import { TelegramIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { BotSettings, SETTINGS_READ } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, TelegramBot, {
		title: messages.message("kindTitle"),
		icon: TelegramIcon,
		views: [],
		configuration: true,
		settings: { component: BotSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
