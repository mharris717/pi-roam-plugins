// Web facet for `rcarmo.themes`: applies the person's chosen PiClaw palette and Default accent tint
// across UI, Shiki code tokens, and Ghostty terminals, and exposes the Themes preference section and ⌘K commands.

import "./effects.css";
import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import {
	CheckIcon,
	type Command,
	command,
	ErrorLine,
	pageHold,
	useAction,
	useCommand,
	useHeld,
	useMe,
	useMessages,
	VisibilityIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	Theme as ChromeTheme,
	MeModalRoute,
	rememberedTheme as rememberedChromeTheme,
} from "@earendil-works/pi-roam/v1/web/chrome";
import { CommandGroup, CommandItem, useCommandMenuQuery } from "@earendil-works/pi-roam/v1/web/commands";
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
	DEFAULT_TINT_OPTIONS,
	normaliseHexTint,
	PalettePreference,
	resolveThemePreset,
	type ThemeId,
	type ThemeMode,
	type ThemePreset,
	TintPreference,
	WEB_THEME_PRESETS,
} from "./contract.ts";
import { deriveSemanticVariables, deriveTintVariables } from "./derive.ts";
import styles from "./gallery.module.css";
import { ThemesIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { themesPlugin } from "./plugin.ts";
import { readRememberedTheme, THEMES_META_ATTR, writeRememberedTheme } from "./remembered.ts";

const CURRENT = ["current"] as const;

export const ChoosePaletteCommand: Command = {
	id: themesPlugin.id("choose-palette"),
	title: messages.message("commandPalette"),
	icon: VisibilityIcon,
};

export const OpenGalleryCommand: Command = {
	id: themesPlugin.id("open-gallery"),
	title: messages.message("commandOpenGallery"),
	icon: ThemesIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, ThemeAppearanceHold);
	command(self, ChoosePaletteCommand);
	command(self, OpenGalleryCommand);
	preferenceSection(self, {
		name: "themes",
		title: messages.message("sectionTitle"),
		icon: ThemesIcon,
		component: ThemeGallerySection,
	});
});

function systemPrefersDark(): boolean {
	try {
		return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
	} catch {
		return false;
	}
}

function setBrowserThemeColor(hex: string | null): void {
	const existing = document.head.querySelector<HTMLMetaElement>(`meta[${THEMES_META_ATTR}]`);
	if (hex === null) {
		existing?.remove();
		return;
	}
	const meta = existing ?? document.createElement("meta");
	meta.name = "theme-color";
	meta.content = hex;
	if (existing === null) {
		meta.setAttribute(THEMES_META_ATTR, "");
		document.head.prepend(meta);
	}
}

/** Page-lifetime follower syncing `PalettePreference`, `TintPreference`, and `pi.chrome.theme` onto `:root`. */
export function ThemeAppearanceHold() {
	const me = useMe();
	const paletteHold = useHeld(MyPreferences, { key: PalettePreference.name }, CURRENT);
	const tintHold = useHeld(MyPreferences, { key: TintPreference.name }, CURRENT);
	const chromeHold = useHeld(MyPreferences, { key: ChromeTheme.name }, CURRENT);

	const initialRemembered = useMemo(readRememberedTheme, []);
	const [knownPalette, setKnownPalette] = useState<ThemeId>(initialRemembered.palette);
	const [knownTint, setKnownTint] = useState<string>(initialRemembered.tint);
	const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark);
	const appliedInlineKeys = useRef<Set<string>>(new Set(Object.keys(initialRemembered.vars)));

	const livePalette =
		paletteHold.kind === "ready" ? readPreferenceValue(PalettePreference, paletteHold.held.data.current) : undefined;
	const liveTint =
		tintHold.kind === "ready" ? readPreferenceValue(TintPreference, tintHold.held.data.current) : undefined;
	const chromeTheme =
		chromeHold.kind === "ready"
			? readPreferenceValue(ChromeTheme, chromeHold.held.data.current)
			: rememberedChromeTheme();

	if (livePalette !== undefined && livePalette !== knownPalette) setKnownPalette(livePalette);
	if (liveTint !== undefined && liveTint !== knownTint) setKnownTint(liveTint);

	const activePalette = livePalette ?? knownPalette;
	const activeTint = normaliseHexTint(liveTint ?? knownTint);

	useEffect(() => {
		if (typeof matchMedia !== "function") return;
		const mq = matchMedia("(prefers-color-scheme: dark)");
		const onChange = () => setSystemDark(mq.matches);
		mq.addEventListener("change", onChange);
		return () => mq.removeEventListener("change", onChange);
	}, []);

	// Pause SynthWave '84 Full keyframe animations when the tab is hidden.
	useEffect(() => {
		if (activePalette !== "synthwave-84-full") {
			delete document.documentElement.dataset.themeMotion;
			return;
		}
		const syncVisibility = () => {
			if (document.visibilityState === "hidden") document.documentElement.dataset.themeMotion = "paused";
			else delete document.documentElement.dataset.themeMotion;
		};
		syncVisibility();
		document.addEventListener("visibilitychange", syncVisibility);
		return () => {
			document.removeEventListener("visibilitychange", syncVisibility);
			delete document.documentElement.dataset.themeMotion;
		};
	}, [activePalette]);

	useLayoutEffect(() => {
		const root = document.documentElement;
		const preset = resolveThemePreset(activePalette);
		const baseMode: ThemeMode = chromeTheme === "system" ? (systemDark ? "dark" : "light") : chromeTheme;
		const effectiveMode: ThemeMode = preset.mode === "auto" ? baseMode : preset.mode;

		for (const key of appliedInlineKeys.current) {
			root.style.removeProperty(key);
		}
		appliedInlineKeys.current.clear();

		if (preset.id === "default") {
			delete root.dataset.piTheme;
			if (activeTint === "") delete root.dataset.piTint;
			else root.dataset.piTint = activeTint;
			if (chromeTheme === "system") delete root.dataset.colorScheme;
			else root.setAttribute("data-color-scheme", chromeTheme);
			// Leave `<meta name="theme-color">` to `pi.chrome` when using the host's default brand surfaces.
			setBrowserThemeColor(null);

			const computed = getComputedStyle(root);
			const tintVars = deriveTintVariables(activeTint, effectiveMode, {
				canvas: computed.getPropertyValue("--semantic-color-background-canvas").trim(),
				textPrimary: computed.getPropertyValue("--semantic-color-text-primary").trim(),
			});
			for (const [key, val] of Object.entries(tintVars)) {
				root.style.setProperty(key, val);
				appliedInlineKeys.current.add(key);
			}
			writeRememberedTheme({
				palette: "default",
				tint: activeTint,
				explicitScheme: null,
				themeColor: null,
				vars: tintVars,
			});
		} else {
			delete root.dataset.piTint;
			root.dataset.piTheme = preset.id;
			root.style.setProperty("color-scheme", effectiveMode);
			appliedInlineKeys.current.add("color-scheme");
			if (preset.mode === "auto") {
				if (chromeTheme === "system") delete root.dataset.colorScheme;
				else root.setAttribute("data-color-scheme", chromeTheme);
			} else {
				// setAttribute always emits a MutationRecord so open Ghostty terminals repaint immediately.
				root.setAttribute("data-color-scheme", preset.mode);
			}
			const chosenSurface = effectiveMode === "light" ? preset.light : preset.dark;
			const bgHex = chosenSurface?.bgPrimary ?? null;
			setBrowserThemeColor(preset.mode === "auto" && chromeTheme === "system" ? null : bgHex);

			const derivedVars = chosenSurface ? deriveSemanticVariables(chosenSurface, effectiveMode) : {};
			for (const [key, val] of Object.entries(derivedVars)) {
				root.style.setProperty(key, val);
				appliedInlineKeys.current.add(key);
			}
			writeRememberedTheme({
				palette: preset.id,
				tint: activeTint,
				explicitScheme: preset.mode === "auto" ? null : preset.mode,
				themeColor: preset.mode === "auto" && chromeTheme === "system" ? null : bgHex,
				vars: derivedVars,
			});
		}

		return () => {
			delete root.dataset.piTheme;
			delete root.dataset.piTint;
			delete root.dataset.themeMotion;
			for (const key of appliedInlineKeys.current) {
				root.style.removeProperty(key);
			}
			appliedInlineKeys.current.clear();
			const restored = rememberedChromeTheme();
			if (restored === "system") delete root.dataset.colorScheme;
			else root.dataset.colorScheme = restored;
			setBrowserThemeColor(null);
		};
	}, [activePalette, activeTint, chromeTheme, systemDark]);

	const signedIn = me?.kind === "person";
	useCommand(ChoosePaletteCommand, signedIn ? () => ({ page: <PaletteCommandPage /> }) : undefined);
	useCommand(OpenGalleryCommand, signedIn ? () => openModalRoute(MeModalRoute, ["themes"]) : undefined);

	return null;
}

function PaletteCommandPage() {
	const [palette, setPalette] = usePreference(PalettePreference);
	const action = useAction();
	const query = useCommandMenuQuery();
	const filtered = useMemo(() => WEB_THEME_PRESETS.filter((p) => rankLabel(query, `${p.label} ${p.id}`) > 0), [query]);
	return (
		<CommandGroup title={messages.message("paletteLabel")}>
			{filtered.map((preset) => (
				<CommandItem
					icon={preset.id === palette ? CheckIcon : undefined}
					key={preset.id}
					onPick={() => action.run((ctx) => setPalette(preset.id, ctx))}
					title={preset.label}
				/>
			))}
		</CommandGroup>
	);
}

type ModeFilter = "all" | "dark" | "light" | "auto";

function swatchColors(preset: ThemePreset): readonly string[] {
	if (preset.id === "default") {
		return ["#fcfcfc", "#1b1b1b", "#3683aa", "#469b6e", "#e26b63"];
	}
	const p = preset.dark ?? preset.light;
	if (!p) return ["#1b1b1b", "#3683aa"];
	return [p.bgPrimary, p.bgSecondary, p.accent, p.success, p.danger];
}

function ThemeGallerySection() {
	const { t } = useMessages(messages);
	const [palette, setPalette] = usePreference(PalettePreference);
	const [tint, setTint] = usePreference(TintPreference);
	const action = useAction();

	const [query, setQuery] = useState("");
	const [modeFilter, setModeFilter] = useState<ModeFilter>("all");
	const [customHex, setCustomHex] = useState(() => normaliseHexTint(tint) || "#1d9bf0");

	const visible = useMemo(() => {
		const q = query.trim().toLowerCase();
		return WEB_THEME_PRESETS.filter((preset) => {
			if (modeFilter !== "all" && preset.mode !== modeFilter) return false;
			if (q === "") return true;
			return preset.label.toLowerCase().includes(q) || preset.id.toLowerCase().includes(q);
		});
	}, [query, modeFilter]);

	const activeTint = normaliseHexTint(tint);

	return (
		<div className={styles.section} data-themes-gallery="">
			<p className={styles.lead}>{t("sectionLead")}</p>
			<div className={styles.tintBox} data-themes-tint-box="">
				<div className={styles.tintRow}>
					<span className={styles.cardTitle}>{t("customTintHeading")}</span>
					<div className={styles.tintSwatches}>
						{DEFAULT_TINT_OPTIONS.filter((opt) => opt.value !== "").map((opt) => (
							<button
								aria-label={opt.label}
								aria-pressed={activeTint === opt.value}
								className={styles.tintDot}
								data-themes-tint-swatch={opt.value}
								key={opt.value}
								onClick={() => {
									setCustomHex(opt.value);
									void action.run(async (ctx) => {
										if (palette !== "default") await setPalette("default", ctx);
										await setTint(opt.value, ctx);
									});
								}}
								style={{ backgroundColor: opt.value }}
								title={opt.label}
								type="button"
							/>
						))}
					</div>
				</div>
				<div className={styles.tintRow}>
					<input
						aria-label={t("customTintInputLabel")}
						className={styles.searchInput}
						data-themes-tint-input=""
						maxLength={7}
						onChange={(e) => setCustomHex(e.currentTarget.value)}
						placeholder="#1d9bf0"
						value={customHex}
					/>
					<Button
						density="compact"
						disabled={normaliseHexTint(customHex) === ""}
						hierarchy="secondary"
						onClick={() => {
							const clean = normaliseHexTint(customHex);
							if (clean === "") return;
							void action.run(async (ctx) => {
								if (palette !== "default") await setPalette("default", ctx);
								await setTint(clean, ctx);
							});
						}}
					>
						{t("customTintApply")}
					</Button>
					{activeTint !== "" ? (
						<Button
							density="compact"
							hierarchy="tertiary"
							onClick={() => void action.run((ctx) => setTint("", ctx))}
						>
							{t("customTintClear")}
						</Button>
					) : null}
				</div>
			</div>

			<div className={styles.toolbar}>
				<input
					aria-label={t("filterLabel")}
					className={styles.searchInput}
					data-themes-search=""
					onChange={(e) => setQuery(e.currentTarget.value)}
					placeholder={t("filterPlaceholder")}
					type="search"
					value={query}
				/>
				<div className={styles.filterGroup}>
					{(
						[
							["all", t("modeAll")],
							["dark", t("modeDark")],
							["light", t("modeLight")],
							["auto", t("modeAuto")],
						] as const
					).map(([mode, label]) => (
						<button
							aria-pressed={modeFilter === mode}
							className={styles.filterChip}
							data-themes-filter={mode}
							key={mode}
							onClick={() => setModeFilter(mode)}
							type="button"
						>
							{label}
						</button>
					))}
				</div>
			</div>

			<ErrorLine text={action.error} />

			<div className={styles.grid} data-themes-grid="">
				{visible.map((preset) => {
					const active = preset.id === palette;
					const modeBadge =
						preset.mode === "auto" ? t("badgeAuto") : preset.mode === "light" ? t("badgeLight") : t("badgeDark");
					return (
						<button
							aria-pressed={active}
							className={styles.card}
							data-active={active ? "true" : "false"}
							data-theme-card={preset.id}
							key={preset.id}
							onClick={() => void action.run((ctx) => setPalette(preset.id, ctx))}
							type="button"
						>
							<div className={styles.cardHead}>
								<span className={styles.cardTitle}>{preset.label}</span>
								<span className={styles.badgeRow}>
									{preset.glow ? <span className={styles.badge}>{t("badgeGlow")}</span> : null}
									{preset.dark?.monochrome ? <span className={styles.badge}>{t("badgeMono")}</span> : null}
									<span className={styles.badge}>{modeBadge}</span>
								</span>
							</div>
							<div className={styles.swatches}>
								{swatchColors(preset).map((hex, idx) => (
									<span
										className={styles.swatch}
										key={`${preset.id}-${idx}`}
										style={{ backgroundColor: hex }}
									/>
								))}
							</div>
						</button>
					);
				})}
			</div>
		</div>
	);
}
