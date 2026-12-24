// Web facet for `rcarmo.browser`: the managed browser's and the remote display's pages (their views and make forms),
// both among what a session offers to make, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ComputerIcon, Recommended, thingPage } from "@earendil-works/pi-roam/v1/web";
import { BrowserScreen } from "./browser-view.tsx";
import { toolCards } from "./cards.ts";
import { BrowserKind, BrowserView, DisplayKind, DisplayView } from "./contract.ts";
import { DISPLAY_READ, DisplayScreen } from "./display-view.tsx";
import { BrowserIcon } from "./icon.tsx";
import { BROWSER_READ } from "./live-view.tsx";
import { BrowserMake, DisplayMake } from "./make-forms.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, BrowserKind, {
		title: messages.message("browserTitle"),
		icon: BrowserIcon,
		views: [
			{
				id: BrowserView,
				title: messages.message("browserTitle"),
				area: "main",
				component: BrowserScreen,
				read: BROWSER_READ,
			},
		],
		make: { component: BrowserMake },
	});
	thingPage(self, DisplayKind, {
		title: messages.message("displayTitle"),
		icon: ComputerIcon,
		views: [
			{
				id: DisplayView,
				title: messages.message("displayTitle"),
				area: "main",
				component: DisplayScreen,
				read: DISPLAY_READ,
				// Another tab shown keeps the connection: drawing it again would sign in to the display anew.
				keepMounted: true,
			},
		],
		make: { component: DisplayMake },
	});
	self.contribute(Recommended, [{ place: SessionWorkspace, kinds: [BrowserKind] }]);
	self.contribute(Translations, messages.translations);
	toolCards(self);
});
