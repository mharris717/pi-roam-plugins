// Personal preferences and helper exports for `rcarmo.powertoys`.

import { bool } from "@earendil-works/pi-roam/v1";
import { powertoysPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";
export {
	COMPOSER_HEIGHT_STORAGE_KEY,
	COMPOSER_MAX_HEIGHT_CAP,
	COMPOSER_MIN_HEIGHT_DESKTOP,
	COMPOSER_MIN_HEIGHT_MOBILE,
	clampComposerHeight,
	readStoredComposerHeight,
	writeStoredComposerHeight,
} from "./resize.ts";
export {
	formatFocusDocumentTitle,
	readFocusedPaneTitle,
	readModalTitle,
	readMountedSessionId,
	readScreenTitle,
	type SessionTitleFacts,
	type SessionTurnStatus,
} from "./title.ts";

/** Enables the vertical thumb dragger on Pi Roam compose boxes when `rcarmo.powertoys` is active. */
export const ComposerResizePreference = powertoysPlugin.preference<boolean>("composer-resize", {
	version: 1,
	schema: bool(),
	default: true,
});

/** Hides the solo "Invite people to this session" chip above the compose box while keeping active collaborator chips visible. */
export const HideInvitePreference = powertoysPlugin.preference<boolean>("hide-invite", {
	version: 1,
	schema: bool(),
	default: true,
});

/** Updates `document.title` with the current session, focused pane, live turn status, and modal/view context. */
export const FocusTitlePreference = powertoysPlugin.preference<boolean>("focus-title", {
	version: 1,
	schema: bool(),
	default: true,
});
