// The editor's look: Elanor's code theme (`@earendil-works/elanor-code-themes`) as CodeMirror's, the same eight syntax
// roles from the same design tokens. The tokens are custom properties, so light, dark and every palette of
// `rcarmo.themes` reach the editor, through its shadow root, as they change.

import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { EditorFontSize } from "./contract.ts";

const role = (name: string) => `var(--semantic-color-text-code-${name})`;

const SYNTAX = HighlightStyle.define([
	{ tag: [t.comment, t.meta], color: role("comment") },
	{ tag: [t.punctuation, t.operator, t.bracket, t.separator, t.processingInstruction], color: role("punctuation") },
	{ tag: [t.keyword, t.modifier, t.self, t.tagName, t.definitionKeyword], color: role("keyword") },
	{ tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: role("function") },
	{ tag: [t.variableName, t.propertyName, t.attributeName, t.labelName], color: role("variable") },
	{ tag: [t.string, t.special(t.string), t.regexp, t.attributeValue, t.inserted], color: role("string") },
	{ tag: [t.number, t.bool, t.null, t.atom, t.escape, t.unit, t.color], color: role("number") },
	{ tag: [t.typeName, t.className, t.namespace], color: role("type") },
	{ tag: t.heading, color: role("keyword"), fontWeight: "bold" },
	{ tag: t.strong, fontWeight: "bold" },
	{ tag: t.emphasis, fontStyle: "italic" },
	{ tag: t.strikethrough, textDecoration: "line-through" },
	{ tag: t.monospace, color: role("string") },
	{ tag: [t.link, t.url], color: "var(--semantic-color-text-link)" },
	{ tag: [t.invalid, t.deleted], color: "var(--semantic-color-text-negative)" },
]);

const FRAME = EditorView.theme({
	"&": {
		height: "100%",
		color: "var(--semantic-color-text-code)",
		backgroundColor: "var(--semantic-color-background-canvas)",
	},
	"&.cm-focused": { outline: "none" },
	".cm-scroller": { overflow: "auto" },
	// On the lines too: the page's own type rules reach editable elements.
	".cm-content, .cm-line, .cm-gutters": {
		fontFamily: "var(--semantic-typography-code-secondary-font-family)",
		fontSize: "var(--editor-font-size, var(--semantic-typography-code-secondary-font-size))",
		lineHeight: "var(--editor-line-height, var(--semantic-typography-code-secondary-line-height))",
	},
	".cm-content": { caretColor: "var(--semantic-color-text-primary)", minHeight: "100%" },
	"&.cm-focused .cm-cursor": { borderLeftColor: "var(--semantic-color-text-primary)" },
	"&.cm-focused .cm-fat-cursor": {
		background: "var(--semantic-color-text-primary)",
		color: "var(--semantic-color-background-canvas) !important",
	},
	"&:not(.cm-focused) .cm-fat-cursor": { outlineColor: "var(--semantic-color-text-secondary)" },
	"&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
		backgroundColor: "color-mix(in srgb, var(--semantic-color-focus-ring) 28%, transparent)",
	},
	".cm-gutters": {
		backgroundColor: "var(--semantic-color-background-canvas)",
		color: "var(--semantic-color-text-secondary)",
		border: "none",
	},
	".cm-activeLine, .cm-activeLineGutter": {
		backgroundColor: "color-mix(in srgb, var(--semantic-color-text-primary) 5%, transparent)",
	},
	"&.cm-focused .cm-matchingBracket": {
		backgroundColor: "color-mix(in srgb, var(--semantic-color-focus-ring) 25%, transparent)",
	},
	".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--semantic-color-icon-warning) 30%, transparent)" },
	".cm-searchMatch-selected": {
		backgroundColor: "color-mix(in srgb, var(--semantic-color-icon-warning) 60%, transparent)",
	},
	".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--semantic-color-text-primary) 12%, transparent)" },
	".cm-trailingSpace": {
		backgroundColor: "color-mix(in srgb, var(--semantic-color-text-negative) 25%, transparent)",
	},
	// Comparing: the text on disk above the person's, in the page's own red and green.
	".cm-changedLine, .cm-insertedLine": {
		backgroundColor: "color-mix(in srgb, var(--semantic-color-icon-positive) 14%, transparent) !important",
	},
	".cm-deletedChunk": {
		backgroundColor: "color-mix(in srgb, var(--semantic-color-text-negative) 12%, transparent) !important",
	},
	"&.cm-merge-b .cm-changedText": {
		background: "color-mix(in srgb, var(--semantic-color-icon-positive) 32%, transparent)",
	},
	".cm-deletedChunk .cm-deletedText": {
		background: "color-mix(in srgb, var(--semantic-color-text-negative) 28%, transparent)",
	},
	".cm-changeGutter": { width: "3px" },
	"& .cm-chunkButtons button[hidden]": { display: "none" },
	// Over the comparison's own white on colour.
	"&.cm-merge-b .cm-chunkButtons button.cm-button": {
		backgroundColor: "var(--semantic-color-background-canvas) !important",
		color: "var(--semantic-color-text-primary) !important",
		border: "1px solid var(--semantic-color-border-primary) !important",
		fontFamily: "var(--semantic-typography-ui-secondary-font-family)",
		cursor: "pointer",
	},
	".cm-collapsedLines": {
		background: "var(--semantic-color-background-surface)",
		color: "var(--semantic-color-text-secondary)",
	},
	".cm-panels": {
		backgroundColor: "var(--semantic-color-background-surface)",
		color: "var(--semantic-color-text-primary)",
		fontFamily: "var(--semantic-typography-ui-secondary-font-family)",
	},
	".cm-panels-top": { borderBottom: "1px solid var(--semantic-color-border-secondary)" },
	".cm-panels-bottom": { borderTop: "1px solid var(--semantic-color-border-secondary)" },
	".cm-textfield": {
		backgroundColor: "var(--semantic-color-background-canvas)",
		color: "var(--semantic-color-text-primary)",
		border: "1px solid var(--semantic-color-border-primary)",
		borderRadius: "var(--semantic-dimension-radius-small)",
	},
	".cm-button": {
		backgroundImage: "none",
		backgroundColor: "var(--semantic-color-background-canvas)",
		color: "var(--semantic-color-text-primary)",
		border: "1px solid var(--semantic-color-border-primary)",
		borderRadius: "var(--semantic-dimension-radius-small)",
	},
	".cm-panel.cm-search [name=close]": { color: "var(--semantic-color-text-secondary)" },
	".cm-vim-panel, .cm-vim-panel input": {
		fontFamily: "var(--semantic-typography-code-secondary-font-family)",
		color: "var(--semantic-color-text-primary)",
	},
});

/** The editor's frame and colours. */
export const LOOK: Extension = [FRAME, syntaxHighlighting(SYNTAX)];

/** The editor's text size: Pi Roam's code size by default. */
export function textSize(size: EditorFontSize): Extension {
	return size === "default"
		? []
		: EditorView.theme({ "&": { "--editor-font-size": `${size}px`, "--editor-line-height": "1.5" } });
}
