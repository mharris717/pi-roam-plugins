// Web facet for `rcarmo.editor`: the File pane's Edit view, and the editor's settings under
// `Your preferences -> Editor` and Cmd/Ctrl+K.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, pageHold, useCommand, useMe } from "@earendil-works/pi-roam/v1/web";
import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome";
import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent } from "react";
import { offerComposer } from "./composers.ts";
import { EDIT_VIEWER } from "./edit-viewer.tsx";
import { EditorIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { editorPlugin } from "./plugin.ts";
import { EditorPreferenceSection } from "./settings.tsx";
import { UnsavedFiles } from "./unsaved-files.tsx";

export const OpenEditorSettingsCommand: Command = {
	id: editorPlugin.id("open-settings"),
	title: messages.message("commandOpenSettings"),
	icon: EditorIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	fileViewer(self, EDIT_VIEWER);
	pageHold(self, EditorPageHold);
	composerPart(self, { slot: "below", part: editorPlugin.id("composer-link"), component: ComposerLink });
	command(self, OpenEditorSettingsCommand);
	preferenceSection(self, {
		name: "editor",
		title: messages.message("sectionTitle"),
		icon: EditorIcon,
		component: EditorPreferenceSection,
	});
});

function EditorPageHold() {
	const me = useMe();
	const signedIn = me?.kind === "person";
	useCommand(OpenEditorSettingsCommand, signedIn ? () => openModalRoute(MeModalRoute, ["editor"]) : undefined);
	return null;
}

/** Lets the editor write into this message field (`composers.ts`), and shows the unsaved files under it. */
function ComposerLink({ where: { session }, insert, focus }: ComposerButtonProps) {
	const write = useEffectEvent((text: string) => {
		insert(text);
		focus();
	});
	useEffect(() => (session === undefined ? undefined : offerComposer(session, (text) => write(text))), [session]);
	return session === undefined ? null : <UnsavedFiles session={session} />;
}
