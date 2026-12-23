// Synchronous `<head>` script (`PageHeadScripts`) that applies the remembered PiClaw palette,
// explicit light/dark scheme, dedicated `theme-color` meta tag, and cached custom properties before first paint.

import { REMEMBERED_KEY, THEMES_META_ATTR } from "./remembered.ts";

export const THEME_HEAD_SCRIPT = `(() => {
	let raw;
	try {
		raw = localStorage.getItem(${JSON.stringify(REMEMBERED_KEY)});
	} catch {
		return;
	}
	if (!raw) return;
	let state;
	try {
		state = JSON.parse(raw);
	} catch {
		return;
	}
	if (!state || typeof state !== "object") return;
	const root = document.documentElement;
	if (typeof state.palette === "string" && state.palette !== "default" && /^[a-z0-9-]+$/.test(state.palette)) {
		root.dataset.piTheme = state.palette;
	}
	if (state.explicitScheme === "light" || state.explicitScheme === "dark") {
		root.dataset.colorScheme = state.explicitScheme;
	}
	if (typeof state.themeColor === "string" && /^#[0-9a-fA-F]{6}$/.test(state.themeColor)) {
		const attr = ${JSON.stringify(THEMES_META_ATTR)};
		const existing = document.head.querySelector("meta[" + attr + "]");
		const meta = existing ?? document.createElement("meta");
		meta.name = "theme-color";
		meta.content = state.themeColor;
		if (!existing) {
			meta.setAttribute(attr, "");
			document.head.prepend(meta);
		}
	}
	if (state.vars && typeof state.vars === "object") {
		for (const [key, val] of Object.entries(state.vars)) {
			if (key.startsWith("--") && typeof val === "string" && val.length <= 120) {
				root.style.setProperty(key, val);
			}
		}
	}
})();`;
