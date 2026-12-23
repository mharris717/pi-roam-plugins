// Web facet for `rcarmo.keepass`: the vault kind's view, make and Settings part, the agent tools' transcript cards, and
// translations.

import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { VaultKind, VaultView } from "./contract.ts";
import { KeepassIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { VaultRoute } from "./vault-route.ts";
import { SETTINGS_READ, VaultSettings } from "./vault-settings.tsx";
import { VAULT_READ, VaultScreen } from "./vault-view.tsx";

/** Each tool's card: what it did, never what it answered. */
const CARDS = [
	["search", messages.message("cardSearched")],
	["entry", messages.message("cardRead")],
	["code", messages.message("cardCode")],
	["inspect-key", messages.message("cardKey")],
	["reveal", messages.message("cardRevealed")],
] as const;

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
		settings: { component: VaultSettings, read: SETTINGS_READ },
	});
	for (const [tool, verb] of CARDS) {
		toolCard(self, agentTool(VaultKind.name, tool), { describe: () => ({ kind: "read", verb, object: undefined }) });
	}
	self.contribute(Translations, messages.translations);
});
