// Web facet for `rcarmo.keepass`: the vault kind's view, make and Settings part, the agent tools' transcript cards, and
// translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { toolCards } from "./cards.ts";
import { RotateApproval, VaultKind, VaultView } from "./contract.ts";
import { KeepassIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { VaultMake } from "./vault-make.tsx";
import { VaultRoute } from "./vault-route.ts";
import { SETTINGS_READ, VaultSettings } from "./vault-settings.tsx";
import { VAULT_READ, VaultScreen } from "./vault-view.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, VaultKind, {
		title: messages.message("kindTitle"),
		icon: KeepassIcon,
		views: [
			{
				id: VaultView,
				title: messages.message("viewTitle"),
				area: "main",
				component: VaultScreen,
				route: VaultRoute,
				read: VAULT_READ,
			},
		],
		make: { component: VaultMake },
		settings: { component: VaultSettings, read: SETTINGS_READ },
	});
	toolCards(self);
	requestForm(self, RotateApproval, undefined, { icon: KeepassIcon });
	self.contribute(Translations, messages.translations);
});
