// Derives Pi Roam semantic custom properties (`--semantic-color-*`) from a ThemePalette,
// preserving WCAG 4.5:1 UI text contrast guards and authored syntax roles without runtime external assets.

import { normaliseHexTint, type ThemeMode, type ThemePalette } from "./catalogue.ts";

export const SYNTAX_ROLES = [
	"keyword",
	"operator",
	"number",
	"string",
	"regexp",
	"comment",
	"variable",
	"variable2",
	"definition",
	"function",
	"local",
	"property",
	"propertyDefinition",
	"type",
	"class",
	"namespace",
	"label",
	"macro",
	"atom",
	"bool",
	"punctuation",
	"meta",
	"link",
	"heading",
	"invalid",
	"deleted",
	"inserted",
] as const;

export type SyntaxRole = (typeof SYNTAX_ROLES)[number];
export type SyntaxPalette = Record<SyntaxRole, string>;

const SYNTAX_FALLBACKS: Partial<Record<SyntaxRole, SyntaxRole>> = {
	regexp: "string",
	variable2: "variable",
	definition: "variable",
	function: "definition",
	local: "variable",
	property: "variable",
	propertyDefinition: "property",
	type: "variable",
	class: "type",
	namespace: "type",
	label: "variable",
	macro: "function",
	atom: "number",
	bool: "atom",
	meta: "keyword",
	link: "string",
	heading: "keyword",
};

function parseRgb(value: string): readonly [number, number, number] | null {
	const hex6 = /^#([\da-f]{6})$/i.exec(value);
	if (hex6 !== null) {
		const raw = hex6[1]!;
		return [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16)];
	}
	const hex3 = /^#([\da-f]{3})$/i.exec(value);
	if (hex3 !== null) {
		const raw = hex3[1]!;
		return [parseInt(raw[0]! + raw[0]!, 16), parseInt(raw[1]! + raw[1]!, 16), parseInt(raw[2]! + raw[2]!, 16)];
	}
	const rgbMatch = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)/i.exec(value);
	if (rgbMatch !== null) {
		return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
	}
	return null;
}

function relativeLuminance(value: string): number {
	const channels = parseRgb(value) ?? [0, 0, 0];
	const lin = channels.map((c) => {
		const n = c / 255;
		return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

/** WCAG 2.1 contrast ratio between two hex/RGB colours. */
export function themeContrast(a: string, b: string): number {
	const x = relativeLuminance(a);
	const y = relativeLuminance(b);
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Maximum-contrast black or white foreground for an accent fill. */
export function themeForeground(accent: string): string {
	return themeContrast("#000000", accent) > themeContrast("#ffffff", accent) ? "#000000" : "#ffffff";
}

/** Mixes colour `a` toward `b` by `weight` (`0..1`). */
export function mixHex(a: string, b: string, weight: number): string {
	const x = parseRgb(a);
	const y = parseRgb(b);
	if (x === null || y === null) return a;
	const clamped = Math.max(0, Math.min(1, weight));
	return `#${x
		.map((v, idx) =>
			Math.round(v * (1 - clamped) + y[idx]! * clamped)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
}

/** Moves `value` toward `foreground` until it reaches `minimum` contrast on every surface. */
export function readableThemeColor(
	value: string,
	foreground: string,
	surfaces: readonly string[],
	minimum = 4.5,
): string {
	if (parseRgb(value) === null || parseRgb(foreground) === null || surfaces.some((s) => parseRgb(s) === null)) {
		return value;
	}
	for (let step = 0; step <= 100; step++) {
		const candidate = mixHex(value, foreground, step / 100);
		if (surfaces.every((bg) => themeContrast(candidate, bg) >= minimum)) return candidate;
	}
	return foreground;
}

/** Formats `value` at `opacity` (`0..1`) as `rgba(...)`. */
export function themeAlpha(value: string, opacity: number): string {
	const channels = parseRgb(value);
	if (channels === null) return `color-mix(in srgb, ${value} ${Math.round(opacity * 100)}%, transparent)`;
	return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${Number(opacity.toFixed(3))})`;
}

function normaliseSyntaxColor(value: string | undefined): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
		return `#${[...trimmed.slice(1)]
			.map((ch) => ch + ch)
			.join("")
			.toLowerCase()}`;
	}
	if (/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) return trimmed.toLowerCase();
	if (/^rgba?\(/i.test(trimmed)) return trimmed;
	return null;
}

/** Completes partial syntax role definitions against the standard syntax fallback chain without contrast remapping. */
export function completeSyntaxPalette(partial: Record<string, string> | undefined, foreground: string): SyntaxPalette {
	const out = {} as SyntaxPalette;
	const resolving = new Set<SyntaxRole>();
	const resolveRole = (key: SyntaxRole): string => {
		if (out[key]) return out[key];
		if (resolving.has(key)) return foreground;
		resolving.add(key);
		const fb = SYNTAX_FALLBACKS[key];
		out[key] = normaliseSyntaxColor(partial?.[key]) ?? (fb ? resolveRole(fb) : foreground);
		resolving.delete(key);
		return out[key];
	};
	for (const role of SYNTAX_ROLES) resolveRole(role);
	return out;
}

function selectionBackground(accent: string, mode: ThemeMode, pairs: readonly (readonly [string, string])[]): string {
	const maximum = mode === "dark" ? 0.28 : 0.2;
	if (parseRgb(accent) === null || pairs.some(([fg, bg]) => parseRgb(fg) === null || parseRgb(bg) === null)) {
		return themeAlpha(accent, maximum);
	}
	for (let step = Math.round(maximum * 100); step >= 0; step--) {
		const alpha = step / 100;
		const ok = pairs.every(
			([fg, bg], idx) =>
				themeContrast(fg, mixHex(bg, accent, alpha)) >= Math.min(idx === 0 ? 4.5 : 3, themeContrast(fg, bg)),
		);
		if (ok) return themeAlpha(accent, alpha);
	}
	return themeAlpha(accent, 0.12);
}

/** Derives the full set of Pi Roam `--semantic-color-*` custom properties for `palette` in `mode`. */
export function deriveSemanticVariables(palette: ThemePalette, mode: ThemeMode): Record<string, string> {
	const canvas = palette.bgPrimary;
	const surface = palette.bgSecondary;
	const secondary = palette.bgSecondary;
	const secondaryHover = palette.bgHover ?? mixHex(secondary, mode === "dark" ? "#ffffff" : "#000000", 0.06);
	const secondaryActive = mixHex(secondaryHover, mode === "dark" ? "#ffffff" : "#000000", 0.06);
	const extreme = palette.monochrome ? palette.textPrimary : mode === "dark" ? "#ffffff" : "#000000";
	const opposite = palette.monochrome ? canvas : mode === "dark" ? "#000000" : "#ffffff";

	const textPrimary = readableThemeColor(palette.textPrimary, extreme, [canvas, surface, secondaryHover], 4.5);
	const textSecondary = readableThemeColor(palette.textSecondary, textPrimary, [canvas, surface, secondaryHover], 4.5);

	const accent = palette.accent;
	const accentHover = palette.accentHover ?? mixHex(accent, extreme, 0.1);
	const accentActive = mixHex(accentHover, extreme, 0.08);
	const onAccent = palette.monochrome ? canvas : themeForeground(accent);

	const danger = palette.danger;
	const success = palette.success;
	const warning = palette.warning ?? "#f0b429";

	const textInfo = readableThemeColor(accent, textPrimary, [canvas, surface], 4.5);
	const textPos = readableThemeColor(success, textPrimary, [canvas, surface], 4.5);
	const textWarn = readableThemeColor(warning, textPrimary, [canvas, surface], 4.5);
	const textNeg = readableThemeColor(danger, textPrimary, [canvas, surface], 4.5);

	const borderPrimary = palette.borderColor;
	const borderSecondary = mixHex(palette.borderColor, canvas, 0.35);
	const borderEdge = themeAlpha(extreme, mode === "dark" ? 0.12 : 0.1);

	const focusRing = readableThemeColor(accent, textPrimary, [canvas, surface], 3);
	const focusHalo = themeAlpha(focusRing, 0.45);
	const focusHaloNeg = themeAlpha(danger, 0.45);

	const codeFg = palette.codeForeground ?? textPrimary;
	const codeBg = palette.codeBackground ?? secondary;
	const syntax = completeSyntaxPalette(palette.syntax, codeFg);

	const secondaryInfo = mixHex(canvas, accent, mode === "dark" ? 0.22 : 0.14);
	const secondaryInfoHover = mixHex(canvas, accent, mode === "dark" ? 0.28 : 0.2);
	const secondaryInfoActive = mixHex(canvas, accent, mode === "dark" ? 0.34 : 0.26);

	const secondaryPos = mixHex(canvas, success, mode === "dark" ? 0.22 : 0.14);
	const secondaryPosHover = mixHex(canvas, success, mode === "dark" ? 0.28 : 0.2);
	const secondaryPosActive = mixHex(canvas, success, mode === "dark" ? 0.34 : 0.26);

	const secondaryWarn = mixHex(canvas, warning, mode === "dark" ? 0.22 : 0.16);
	const secondaryWarnHover = mixHex(canvas, warning, mode === "dark" ? 0.28 : 0.22);
	const secondaryWarnActive = mixHex(canvas, warning, mode === "dark" ? 0.34 : 0.28);

	const secondaryNeg = mixHex(canvas, danger, mode === "dark" ? 0.22 : 0.14);
	const secondaryNegHover = mixHex(canvas, danger, mode === "dark" ? 0.28 : 0.2);
	const secondaryNegActive = mixHex(canvas, danger, mode === "dark" ? 0.34 : 0.26);

	const onSecInfo = readableThemeColor(accent, textPrimary, [secondaryInfo], 4.5);
	const onSecPos = readableThemeColor(success, textPrimary, [secondaryPos], 4.5);
	const onSecWarn = readableThemeColor(warning, textPrimary, [secondaryWarn], 4.5);
	const onSecNeg = readableThemeColor(danger, textPrimary, [secondaryNeg], 4.5);

	const primaryNeutral = mixHex(canvas, textPrimary, 0.32);
	const primaryNeutralHover = mixHex(canvas, textPrimary, 0.4);
	const primaryNeutralActive = mixHex(canvas, textPrimary, 0.48);

	const selection = selectionBackground(accent, mode, [
		[textPrimary, canvas],
		[codeFg, codeBg],
	]);

	return {
		"--rcarmo-themes-selection": selection,
		"--semantic-color-background-activity": themeAlpha(extreme, 0.05),
		"--semantic-color-background-backdrop": themeAlpha("#000000", mode === "dark" ? 0.42 : 0.2),
		"--semantic-color-background-canvas": canvas,
		"--semantic-color-background-surface": surface,
		"--semantic-color-background-skeleton": mixHex(canvas, borderPrimary, 0.55),
		"--semantic-color-background-switch": mixHex(canvas, textSecondary, 0.45),
		"--semantic-color-background-switch-knob": opposite,
		"--semantic-color-background-fill-inverse": textPrimary,
		"--semantic-color-background-fill-inverse-hover": mixHex(textPrimary, canvas, 0.1),
		"--semantic-color-background-fill-inverse-active": mixHex(textPrimary, canvas, 0.18),
		"--semantic-color-background-fill-primary": accent,
		"--semantic-color-background-fill-primary-hover": accentHover,
		"--semantic-color-background-fill-primary-active": accentActive,
		"--semantic-color-background-fill-primary-information": accent,
		"--semantic-color-background-fill-primary-information-hover": accentHover,
		"--semantic-color-background-fill-primary-information-active": accentActive,
		"--semantic-color-background-fill-primary-positive": success,
		"--semantic-color-background-fill-primary-positive-hover": mixHex(success, extreme, 0.1),
		"--semantic-color-background-fill-primary-positive-active": mixHex(success, extreme, 0.18),
		"--semantic-color-background-fill-primary-warning": warning,
		"--semantic-color-background-fill-primary-warning-hover": mixHex(warning, extreme, 0.1),
		"--semantic-color-background-fill-primary-warning-active": mixHex(warning, extreme, 0.18),
		"--semantic-color-background-fill-primary-negative": danger,
		"--semantic-color-background-fill-primary-negative-hover": mixHex(danger, extreme, 0.1),
		"--semantic-color-background-fill-primary-negative-active": mixHex(danger, extreme, 0.18),
		"--semantic-color-background-fill-primary-neutral": primaryNeutral,
		"--semantic-color-background-fill-primary-neutral-hover": primaryNeutralHover,
		"--semantic-color-background-fill-primary-neutral-active": primaryNeutralActive,
		"--semantic-color-background-fill-secondary": secondary,
		"--semantic-color-background-fill-secondary-hover": secondaryHover,
		"--semantic-color-background-fill-secondary-active": secondaryActive,
		"--semantic-color-background-fill-secondary-information": secondaryInfo,
		"--semantic-color-background-fill-secondary-information-hover": secondaryInfoHover,
		"--semantic-color-background-fill-secondary-information-active": secondaryInfoActive,
		"--semantic-color-background-fill-secondary-positive": secondaryPos,
		"--semantic-color-background-fill-secondary-positive-hover": secondaryPosHover,
		"--semantic-color-background-fill-secondary-positive-active": secondaryPosActive,
		"--semantic-color-background-fill-secondary-warning": secondaryWarn,
		"--semantic-color-background-fill-secondary-warning-hover": secondaryWarnHover,
		"--semantic-color-background-fill-secondary-warning-active": secondaryWarnActive,
		"--semantic-color-background-fill-secondary-negative": secondaryNeg,
		"--semantic-color-background-fill-secondary-negative-hover": secondaryNegHover,
		"--semantic-color-background-fill-secondary-negative-active": secondaryNegActive,
		"--semantic-color-background-fill-selected": accent,
		"--semantic-color-background-fill-selected-hover": accentHover,
		"--semantic-color-background-fill-selected-active": accentActive,
		"--semantic-color-background-fill-ghost-hover": themeAlpha(accent, 0.1),
		"--semantic-color-background-fill-ghost-active": themeAlpha(accent, 0.18),
		"--semantic-color-background-fill-ghost-information-hover": themeAlpha(accent, 0.1),
		"--semantic-color-background-fill-ghost-information-active": themeAlpha(accent, 0.18),
		"--semantic-color-background-fill-ghost-positive-hover": themeAlpha(success, 0.1),
		"--semantic-color-background-fill-ghost-positive-active": themeAlpha(success, 0.18),
		"--semantic-color-background-fill-ghost-warning-hover": themeAlpha(warning, 0.12),
		"--semantic-color-background-fill-ghost-warning-active": themeAlpha(warning, 0.2),
		"--semantic-color-background-fill-ghost-negative-hover": themeAlpha(danger, 0.1),
		"--semantic-color-background-fill-ghost-negative-active": themeAlpha(danger, 0.18),
		"--semantic-color-background-fill-ghost-neutral-hover": themeAlpha(extreme, 0.08),
		"--semantic-color-background-fill-ghost-neutral-active": themeAlpha(extreme, 0.14),
		"--semantic-color-border-edge": borderEdge,
		"--semantic-color-border-primary": borderPrimary,
		"--semantic-color-border-secondary": borderSecondary,
		"--semantic-color-border-information": readableThemeColor(accent, textPrimary, [canvas], 3),
		"--semantic-color-border-positive": readableThemeColor(success, textPrimary, [canvas], 3),
		"--semantic-color-border-warning": readableThemeColor(warning, textPrimary, [canvas], 3),
		"--semantic-color-border-negative": readableThemeColor(danger, textPrimary, [canvas], 3),
		"--semantic-color-focus-ring": focusRing,
		"--semantic-color-focus-ring-positive": readableThemeColor(success, textPrimary, [canvas], 3),
		"--semantic-color-focus-ring-warning": readableThemeColor(warning, textPrimary, [canvas], 3),
		"--semantic-color-focus-ring-negative": readableThemeColor(danger, textPrimary, [canvas], 3),
		"--semantic-color-focus-halo": focusHalo,
		"--semantic-color-focus-halo-negative": focusHaloNeg,
		"--semantic-color-text-primary": textPrimary,
		"--semantic-color-text-secondary": textSecondary,
		"--semantic-color-text-link": textInfo,
		"--semantic-color-text-information": textInfo,
		"--semantic-color-text-positive": textPos,
		"--semantic-color-text-warning": textWarn,
		"--semantic-color-text-negative": textNeg,
		"--semantic-color-text-on-inverse-fill": canvas,
		"--semantic-color-text-on-primary-fill": onAccent,
		"--semantic-color-icon-on-selected-fill": onAccent,
		"--semantic-color-text-on-secondary-fill": textPrimary,
		"--semantic-color-text-on-secondary-fill-information": onSecInfo,
		"--semantic-color-text-on-secondary-fill-positive": onSecPos,
		"--semantic-color-text-on-secondary-fill-warning": onSecWarn,
		"--semantic-color-text-on-secondary-fill-negative": onSecNeg,
		"--semantic-color-logo-earendil": textPrimary,
		"--semantic-color-logo-monochrome": textPrimary,
		"--semantic-color-logo-wordmark": textPrimary,
		"--semantic-color-logo-symbol-1": accent,
		"--semantic-color-logo-symbol-2": danger,
		"--semantic-color-logo-symbol-3": warning,
		"--semantic-color-logo-symbol-4": syntax.type,
		"--semantic-color-text-code": codeFg,
		"--semantic-color-text-code-comment": syntax.comment,
		"--semantic-color-text-code-punctuation": syntax.punctuation,
		"--semantic-color-text-code-keyword": syntax.keyword,
		"--semantic-color-text-code-function": syntax.function,
		"--semantic-color-text-code-variable": syntax.variable,
		"--semantic-color-text-code-string": syntax.string,
		"--semantic-color-text-code-number": syntax.number,
		"--semantic-color-text-code-type": syntax.type,
		"--semantic-color-text-message-sender-1": textInfo,
		"--semantic-color-text-message-sender-2": textNeg,
		"--semantic-color-text-message-sender-3": textPos,
		"--semantic-color-text-message-sender-4": readableThemeColor(syntax.type, textPrimary, [canvas], 4.5),
		"--semantic-color-text-message-sender-5": readableThemeColor(syntax.keyword, textPrimary, [canvas], 4.5),
		"--semantic-color-text-message-sender-6": textWarn,
		"--semantic-color-background-fill-data-viz-100": accent,
		"--semantic-color-background-fill-data-viz-200": success,
		"--semantic-color-background-fill-data-viz-300": warning,
		"--semantic-color-background-fill-data-viz-400": danger,
		"--semantic-color-background-fill-data-viz-500": syntax.keyword,
		"--semantic-color-background-fill-data-viz-600": syntax.type,
		"--semantic-shadow-popup":
			mode === "dark" ? "2px 4px 16px 0px rgb(0% 0% 0% / 0.55)" : "2px 4px 16px 0px rgb(0% 0% 0% / 0.14)",
		"--semantic-shadow-sticky":
			mode === "dark" ? "0px 4px 8px 0px rgb(0% 0% 0% / 0.25)" : "0px 4px 8px 0px rgb(0% 0% 0% / 0.08)",
	};
}

export interface HostBaseColors {
	readonly canvas?: string | undefined;
	readonly textPrimary?: string | undefined;
}

/** Derives accent-only override tokens when `default` is active with a custom hex tint. */
export function deriveTintVariables(
	tint: string,
	mode: ThemeMode,
	hostColors?: HostBaseColors,
): Record<string, string> {
	const hex = normaliseHexTint(tint);
	if (hex === "") return {};
	const canvas =
		hostColors?.canvas && parseRgb(hostColors.canvas) !== null
			? hostColors.canvas
			: mode === "dark"
				? "#1b1b1b"
				: "#fcfcfc";
	const textPrimary =
		hostColors?.textPrimary && parseRgb(hostColors.textPrimary) !== null
			? hostColors.textPrimary
			: mode === "dark"
				? "#f5f5f5"
				: "#171717";
	const extreme = mode === "dark" ? "#ffffff" : "#000000";
	const hover = mixHex(hex, extreme, 0.1);
	const active = mixHex(hover, extreme, 0.08);
	const onAccent = themeForeground(hex);
	const link = readableThemeColor(hex, textPrimary, [canvas], 4.5);
	const ring = readableThemeColor(hex, textPrimary, [canvas], 3);
	const sec = mixHex(canvas, hex, mode === "dark" ? 0.22 : 0.14);
	return {
		"--rcarmo-themes-selection": themeAlpha(hex, mode === "dark" ? 0.28 : 0.2),
		"--semantic-color-background-fill-primary": hex,
		"--semantic-color-background-fill-primary-hover": hover,
		"--semantic-color-background-fill-primary-active": active,
		"--semantic-color-background-fill-primary-information": hex,
		"--semantic-color-background-fill-primary-information-hover": hover,
		"--semantic-color-background-fill-primary-information-active": active,
		"--semantic-color-background-fill-selected": hex,
		"--semantic-color-background-fill-selected-hover": hover,
		"--semantic-color-background-fill-selected-active": active,
		"--semantic-color-background-fill-secondary-information": sec,
		"--semantic-color-background-fill-secondary-information-hover": mixHex(canvas, hex, mode === "dark" ? 0.28 : 0.2),
		"--semantic-color-background-fill-secondary-information-active": mixHex(
			canvas,
			hex,
			mode === "dark" ? 0.34 : 0.26,
		),
		"--semantic-color-background-fill-ghost-hover": themeAlpha(hex, 0.1),
		"--semantic-color-background-fill-ghost-active": themeAlpha(hex, 0.18),
		"--semantic-color-background-fill-ghost-information-hover": themeAlpha(hex, 0.1),
		"--semantic-color-background-fill-ghost-information-active": themeAlpha(hex, 0.18),
		"--semantic-color-text-on-primary-fill": onAccent,
		"--semantic-color-icon-on-selected-fill": onAccent,
		"--semantic-color-text-link": link,
		"--semantic-color-text-information": link,
		"--semantic-color-text-on-secondary-fill-information": readableThemeColor(hex, textPrimary, [sec], 4.5),
		"--semantic-color-border-information": ring,
		"--semantic-color-focus-ring": ring,
		"--semantic-color-focus-halo": themeAlpha(ring, 0.45),
	};
}
