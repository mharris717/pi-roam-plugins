// Personal editor preferences for `rcarmo.editor` (kept per person by `pi.preferences`).

import { bool, oneOf } from "@earendil-works/pi-roam/v1";
import { editorPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The text sizes the editor offers, in pixels as text; `default` follows Pi Roam's own code size. */
export const FONT_SIZES = ["default", "11", "12", "13", "14", "16", "18", "20"] as const;

/** A text size of the editor (see `FONT_SIZES`). */
export type EditorFontSize = (typeof FONT_SIZES)[number];

/** How many columns a tab takes, as text; also how far Tab indents a file that indents with spaces. */
export const TAB_SIZES = ["2", "4", "8"] as const;

/** A tab size of the editor (see `TAB_SIZES`). */
export type EditorTabSize = (typeof TAB_SIZES)[number];

/** Turns on Vim keys: normal, insert and visual modes, and `:w` to save. */
export const VimPreference = editorPlugin.preference<boolean>("vim", {
	version: 1,
	schema: bool(),
	default: false,
});

/** The editor's text size. */
export const FontSizePreference = editorPlugin.preference<EditorFontSize>("font-size", {
	version: 1,
	schema: oneOf(...FONT_SIZES),
	default: "default",
});

/** Marks spaces, tabs and trailing whitespace. */
export const WhitespacePreference = editorPlugin.preference<boolean>("whitespace", {
	version: 1,
	schema: bool(),
	default: false,
});

/** Wraps lines too long for the pane instead of scrolling sideways. */
export const WrapPreference = editorPlugin.preference<boolean>("wrap", {
	version: 1,
	schema: bool(),
	default: true,
});

/** The editor's tab size. */
export const TabSizePreference = editorPlugin.preference<EditorTabSize>("tab-size", {
	version: 1,
	schema: oneOf(...TAB_SIZES),
	default: "4",
});
