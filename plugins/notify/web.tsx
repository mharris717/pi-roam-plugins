// Web facet for `rcarmo.notify`: the channel kind's look, make form and Settings part, and the composer part that says
// which session its person is looking at.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { toolCards } from "./cards.ts";
import { PushKind } from "./contract.ts";
import { NotifyIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { notifyPlugin } from "./plugin.ts";
import { PushMake, PushSettings, PushStatus, SETTINGS_READ } from "./settings.tsx";
import { ViewingPart } from "./viewing.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, PushKind, {
		title: messages.message("kindTitle"),
		icon: NotifyIcon,
		views: [],
		configuration: true,
		make: { component: PushMake },
		settings: { component: PushSettings, read: SETTINGS_READ },
		status: { component: PushStatus, read: ["service", "ready"] },
	});
	composerPart(self, { slot: "below", part: notifyPlugin.id("viewing"), component: ViewingPart });
	self.contribute(Translations, messages.translations);
	toolCards(self);
});
