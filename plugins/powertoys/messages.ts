// English strings for `rcarmo.powertoys`.

import { powertoysPlugin } from "./plugin.ts";

export const messages = powertoysPlugin.messages({
	en: {
		sectionTitle: "PowerToys",
		sectionLead: "Client shell enhancements. Each option takes effect immediately without reloading the page.",
		commandOpenSettings: "Open PowerToys settings…",
		composerResizeLabel: "Enable resizable compose box",
		composerResizeDescription:
			"Show a top thumb dragger on compose boxes to resize their height (double-click to reset).",
		hideInviteLabel: 'Hide "Invite people" from the compose box',
		hideInviteDescription:
			"Hide the solo session-invite chip above the compose box while keeping active collaborator indicators visible.",
		focusTitleLabel: "Update browser title with current focus",
		focusTitleDescription:
			"Update the browser tab title with the active session name, focused pane, live turn status, and open modal or view.",
		handleLabel: "Resize compose box",
		handleHint: "Drag vertically to resize compose box; double-click to reset height",
		defaultPaneTitle: "Chat",
		inboxScreenTitle: "Inbox",
		newSessionScreenTitle: "New session",
	},
});
