// Personal appearance preferences and shared theme catalogue exports for `rcarmo.themes`.

import { oneOf, str } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_TINT_OPTIONS,
	normaliseHexTint,
	resolveThemePreset,
	THEME_ALIASES,
	THEME_IDS,
	type ThemeId,
	type ThemeMode,
	type ThemePalette,
	type ThemePreset,
	WEB_THEME_PRESETS,
} from "./catalogue.ts";
import { themesPlugin } from "./plugin.ts";

export {
	DEFAULT_TINT_OPTIONS,
	normaliseHexTint,
	resolveThemePreset,
	THEME_ALIASES,
	THEME_IDS,
	type ThemeId,
	type ThemeMode,
	type ThemePalette,
	type ThemePreset,
	WEB_THEME_PRESETS,
};
export { messages } from "./messages.ts";

/** The person's chosen colour palette across Pi Roam pages (`default` keeps Pi Roam's native tokens). */
export const PalettePreference = themesPlugin.preference<ThemeId>("palette", {
	version: 1,
	schema: oneOf(...THEME_IDS),
	default: "default",
});

/** Optional `#rrggbb` accent override applied only when `PalettePreference` is `"default"`. */
export const TintPreference = themesPlugin.preference<string>("tint", {
	version: 1,
	schema: str({ max: 7, pattern: "^(|#[0-9a-fA-F]{6})$" }),
	default: "",
});
