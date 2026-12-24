// Web facet for `rcarmo.restic`: the repository's page (its backups and runs) and its settings.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { toolCards } from "./cards.ts";
import { RepositoryKind, RepositoryView } from "./contract.ts";
import { ResticIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { RepositoryScreen } from "./repository-view.tsx";
import { RepositorySettings, SETTINGS_READ } from "./settings.tsx";
import { REPOSITORY_READ } from "./view-types.ts";

export default defineFacet((_host, self) => {
	thingPage(self, RepositoryKind, {
		title: messages.message("kindTitle"),
		icon: ResticIcon,
		views: [
			{
				id: RepositoryView,
				title: messages.message("viewTitle"),
				area: "main",
				component: RepositoryScreen,
				read: REPOSITORY_READ,
			},
		],
		settings: { component: RepositorySettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
	toolCards(self);
});
