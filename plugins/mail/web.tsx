// The Mail plugin on the page: the mailbox's title, icon, view and Settings part, the approval request's form, the
// file pane's viewer of `.eml` files, and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { ApprovalForm } from "./approval-form.tsx";
import { toolCards } from "./cards.ts";
import { EML_TYPE, MailboxKind, MailboxView, SendApproval } from "./contract.ts";
import { EmlViewer } from "./eml-viewer.tsx";
import { MailIcon } from "./icon.tsx";
import { MailboxSettings, SETTINGS_READ } from "./mail-settings.tsx";
import { MAIL_READ, MailView } from "./mail-view.tsx";
import { messages } from "./messages.ts";
import { mailPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	thingPage(self, MailboxKind, {
		title: messages.message("kindTitle"),
		icon: MailIcon,
		views: [
			{
				id: MailboxView,
				title: messages.message("viewInbox"),
				area: "main",
				component: MailView,
				read: MAIL_READ,
			},
		],
		settings: { component: MailboxSettings, read: SETTINGS_READ },
	});
	requestForm(self, SendApproval, ApprovalForm, {
		title: messages.message("requestTitle"),
		icon: MailIcon,
	});
	fileViewer(self, {
		viewer: mailPlugin.id("message"),
		title: messages.message("viewerTitle"),
		extensions: [EML_TYPE.extension],
		holds: "bytes",
		component: EmlViewer,
	});
	fileTypes(self, [EML_TYPE]);
	self.contribute(Translations, messages.translations);
	toolCards(self);
});
