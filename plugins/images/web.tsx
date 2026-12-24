// Web facet for `rcarmo.images`: the Images pane beside a session's conversation, the image tools' switches page and
// their lines in the transcript.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { SessionParts, sidePart, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { IMAGE_CARDS } from "./cards.ts";
import { IMAGE_SWITCHES, ImageToolsKind } from "./contract.ts";
import { ImagesPaneToken } from "./contract.web.ts";
import { ImagesIcon } from "./icon.tsx";
import { ImagesPane } from "./images-pane.tsx";
import { messages } from "./messages.ts";
import { imagesRoute } from "./pane-route.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: ImagesPaneToken,
			title: messages.message("title"),
			icon: ImagesIcon,
			component: ImagesPane,
			route: imagesRoute,
			// A mask half painted is only here: kept while another view of the group shows.
			keepMounted: true,
		}),
	]);
	switchesPage(self, ImageToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: ImagesIcon,
		switches: IMAGE_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			help: { label: messages.message("toolHelp") },
			process: { label: messages.message("toolProcess"), line: messages.message("toolProcessLine") },
			inpaint: { label: messages.message("toolInpaint"), line: messages.message("toolInpaintLine") },
		},
	});
	for (const { tool, card } of IMAGE_CARDS) toolCard(self, tool, card);
});
