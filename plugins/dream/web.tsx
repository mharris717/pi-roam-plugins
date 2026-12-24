// Web facet for `rcarmo.dream`: the notes' view, make form, settings and translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { toolCards } from "./cards.ts";
import { NotesKind, NotesView } from "./contract.ts";
import { DreamIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { NotesMake, NotesSettings, SETTINGS_READ } from "./notes-settings.tsx";
import { NotesScreen, VIEW_READ } from "./notes-view.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, NotesKind, {
		title: messages.message("kindTitle"),
		icon: DreamIcon,
		views: [
			{ id: NotesView, title: messages.message("view"), area: "main", component: NotesScreen, read: VIEW_READ },
		],
		make: { component: NotesMake },
		settings: { component: NotesSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
	toolCards(self);
});
