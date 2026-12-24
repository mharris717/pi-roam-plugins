// Web facet for `rcarmo.portainer`: the endpoint kind's fleet page, its Settings part and make form, and translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { toolCards } from "./cards.ts";
import { EndpointKind, FleetView } from "./contract.ts";
import { EndpointMake, EndpointSettings, EndpointStatus, SETTINGS_READ } from "./endpoint-settings.tsx";
import { FLEET_READ, FleetScreen } from "./fleet.tsx";
import { PortainerIcon } from "./icon.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, EndpointKind, {
		title: messages.message("kindTitle"),
		icon: PortainerIcon,
		views: [
			{
				id: FleetView,
				title: messages.message("fleetView"),
				area: "main",
				component: FleetScreen,
				read: FLEET_READ,
			},
		],
		settings: { component: EndpointSettings, read: SETTINGS_READ },
		status: { component: EndpointStatus, read: ["hasKey", "health"] },
		make: { component: EndpointMake },
	});
	self.contribute(Translations, messages.translations);
	toolCards(self);
});
