// Server facet for `rcarmo.powertoys`: registers personal PowerToys preferences.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { ComposerResizePreference, FocusTitlePreference, HideInvitePreference } from "./contract.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [ComposerResizePreference, HideInvitePreference, FocusTitlePreference]);
});
