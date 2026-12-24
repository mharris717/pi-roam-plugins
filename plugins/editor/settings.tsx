// "Editor" under Your preferences: the person's Vim keys, whitespace marks, text size and tab size.

import { Stack } from "@earendil-works/elanor-react";
import { CheckRow, ErrorLine, RowList, RowNote, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { PreferenceChoice, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import {
	FONT_SIZES,
	FontSizePreference,
	TAB_SIZES,
	TabSizePreference,
	VimPreference,
	WhitespacePreference,
	WrapPreference,
} from "./contract.ts";
import { messages } from "./messages.ts";

export function EditorPreferenceSection() {
	const { t } = useMessages(messages);
	const [vim, setVim] = usePreference(VimPreference);
	const [whitespace, setWhitespace] = usePreference(WhitespacePreference);
	const [wrap, setWrap] = usePreference(WrapPreference);
	const [fontSize, setFontSize] = usePreference(FontSizePreference);
	const [tabSize, setTabSize] = usePreference(TabSizePreference);
	const vimAction = useAction();
	const whitespaceAction = useAction();
	const wrapAction = useAction();
	return (
		<Stack
			data-editor-settings=""
			gap="small"
			style={{ paddingBlockStart: "var(--semantic-dimension-space-padding-medium)" }}
		>
			<RowNote>{t("sectionLead")}</RowNote>
			<RowList>
				<CheckRow
					checked={vim}
					data={{ "data-editor-vim-checkbox": "" }}
					description={t("vimDescription")}
					disabled={vimAction.pending}
					label={t("vimLabel")}
					onChange={(next) => void vimAction.run((ctx) => setVim(next, ctx))}
				/>
				<CheckRow
					checked={wrap}
					data={{ "data-editor-wrap-checkbox": "" }}
					description={t("wrapDescription")}
					disabled={wrapAction.pending}
					label={t("wrapLabel")}
					onChange={(next) => void wrapAction.run((ctx) => setWrap(next, ctx))}
				/>
				<CheckRow
					checked={whitespace}
					data={{ "data-editor-whitespace-checkbox": "" }}
					description={t("whitespaceDescription")}
					disabled={whitespaceAction.pending}
					label={t("whitespaceLabel")}
					onChange={(next) => void whitespaceAction.run((ctx) => setWhitespace(next, ctx))}
				/>
				<PreferenceChoice
					data={{ "data-editor-font-size": "" }}
					description={undefined}
					label={t("fontSizeLabel")}
					onPick={setFontSize}
					options={FONT_SIZES.map((value) => ({
						value,
						label: value === "default" ? t("fontSizeDefault") : t("fontSizePixels", value),
					}))}
					value={fontSize}
				/>
				<PreferenceChoice
					data={{ "data-editor-tab-size": "" }}
					description={t("tabSizeDescription")}
					label={t("tabSizeLabel")}
					onPick={setTabSize}
					options={TAB_SIZES.map((value) => ({ value, label: value }))}
					value={tabSize}
				/>
			</RowList>
			<ErrorLine text={vimAction.error ?? wrapAction.error ?? whitespaceAction.error} />
		</Stack>
	);
}
