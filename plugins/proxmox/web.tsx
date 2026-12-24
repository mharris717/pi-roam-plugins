// Web facet for `rcarmo.proxmox`: the cluster's dashboard and Settings part, the question an agent's change raises, and
// the texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { toolCards } from "./cards.ts";
import { ClusterSettingsPart, SETTINGS_READ } from "./connection.tsx";
import { ChangeRequest, ClusterKind, ClusterView } from "./contract.ts";
import { CLUSTER_READ, ClusterScreen } from "./dashboard.tsx";
import { ProxmoxIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { ChangeDescription } from "./question-view.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ClusterKind, {
		title: messages.message("kindTitle"),
		icon: ProxmoxIcon,
		views: [
			{
				id: ClusterView,
				title: messages.message("view"),
				area: "main",
				component: ClusterScreen,
				read: CLUSTER_READ,
			},
		],
		settings: { component: ClusterSettingsPart, read: SETTINGS_READ },
	});
	requestForm(self, ChangeRequest, undefined, { icon: ProxmoxIcon, description: ChangeDescription });
	self.contribute(Translations, messages.translations);
	toolCards(self);
});
