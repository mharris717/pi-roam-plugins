// Browser-local remembered theme state for zero-flash first paint before Chord's WebSocket connects.

import { normaliseHexTint, THEME_IDS, type ThemeId, type ThemeMode } from "./catalogue.ts";
import { themesPlugin } from "./plugin.ts";

export const REMEMBERED_KEY = themesPlugin.id("remembered");
export const CHOSEN_THEME_META = "data-chosen-theme-color";

export interface RememberedThemeState {
	readonly palette: ThemeId;
	readonly tint: string;
	readonly explicitScheme: ThemeMode | null;
	readonly themeColor: string | null;
	readonly vars: Readonly<Record<string, string>>;
}

const VALID_IDS: ReadonlySet<string> = new Set(THEME_IDS);

function safeStorage(): Storage | undefined {
	try {
		return localStorage;
	} catch {
		return undefined;
	}
}

export function readRememberedTheme(): RememberedThemeState {
	const fallback: RememberedThemeState = {
		palette: "default",
		tint: "",
		explicitScheme: null,
		themeColor: null,
		vars: {},
	};
	const raw = safeStorage()?.getItem(REMEMBERED_KEY);
	if (!raw) return fallback;
	try {
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		const palette =
			typeof parsed.palette === "string" && VALID_IDS.has(parsed.palette) ? (parsed.palette as ThemeId) : "default";
		const tint = typeof parsed.tint === "string" ? normaliseHexTint(parsed.tint) : "";
		const explicitScheme =
			parsed.explicitScheme === "light" || parsed.explicitScheme === "dark" ? parsed.explicitScheme : null;
		const themeColor =
			typeof parsed.themeColor === "string" && /^#[0-9a-f]{6}$/i.test(parsed.themeColor) ? parsed.themeColor : null;
		const vars: Record<string, string> = {};
		if (parsed.vars !== null && typeof parsed.vars === "object" && !Array.isArray(parsed.vars)) {
			for (const [k, v] of Object.entries(parsed.vars as Record<string, unknown>)) {
				if (k.startsWith("--") && typeof v === "string" && v.length <= 120) vars[k] = v;
			}
		}
		return { palette, tint, explicitScheme, themeColor, vars };
	} catch {
		return fallback;
	}
}

export function writeRememberedTheme(state: RememberedThemeState): void {
	try {
		if (state.palette === "default" && state.tint === "") {
			safeStorage()?.removeItem(REMEMBERED_KEY);
			return;
		}
		safeStorage()?.setItem(REMEMBERED_KEY, JSON.stringify(state));
	} catch {
		// Ignore quota or sandboxed-storage refusals.
	}
}
