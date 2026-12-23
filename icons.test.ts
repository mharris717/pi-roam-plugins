import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { checkRepoIcons, validateMosaicSvg } from "./scripts/check-icons.ts";
import {
	DARK_ICON_THEME,
	ICON_ITEMS,
	LIGHT_ICON_THEME,
	renderMosaicIcon,
	renderPluginIconTsx,
} from "./scripts/generate-icons.ts";

describe("Pi Mosaic & Wire dual-theme icon specification", () => {
	test("every generated adaptive, light, and dark icon passes structural and palette rules", () => {
		expect(ICON_ITEMS.length).toBe(25);
		for (const item of ICON_ITEMS) {
			const adaptive = renderMosaicIcon(item.slug, "adaptive");
			const light = renderMosaicIcon(item.slug, "light");
			const dark = renderMosaicIcon(item.slug, "dark");

			expect(validateMosaicSvg(adaptive, item.assetPath, "adaptive")).toEqual([]);
			expect(validateMosaicSvg(light, item.lightAssetPath, "light")).toEqual([]);
			expect(validateMosaicSvg(dark, item.darkAssetPath, "dark")).toEqual([]);

			// Light icons must explicitly have light background + dark lines
			expect(light).toContain(`fill="${LIGHT_ICON_THEME.tileBg}"`);
			expect(light).toContain(`stroke="${LIGHT_ICON_THEME.wireStroke}"`);
			expect(light).not.toContain(DARK_ICON_THEME.tileBg);

			// Dark icons must explicitly have dark background + light lines
			expect(dark).toContain(`fill="${DARK_ICON_THEME.tileBg}"`);
			expect(dark).toContain(`stroke="${DARK_ICON_THEME.wireStroke}"`);
			expect(dark).not.toContain(LIGHT_ICON_THEME.tileBg);
		}
	});

	test("rejects forbidden <defs>/id attributes, off-palette colors, and dark tiles in light scheme", () => {
		const validLight = renderMosaicIcon("sample", "light");

		const withId = validLight.replace(`<g stroke=`, `<g id="bad" stroke=`);
		expect(validateMosaicSvg(withId, "bad-id.svg", "light").some((e) => e.includes("id="))).toBe(true);

		const withOffPaletteHex = validLight.replace(LIGHT_ICON_THEME.cells.coral, "#FF00FF");
		expect(validateMosaicSvg(withOffPaletteHex, "bad-hex.svg", "light").some((e) => e.includes("#FF00FF"))).toBe(true);

		const darkPassedAsLight = renderMosaicIcon("sample", "dark");
		expect(validateMosaicSvg(darkPassedAsLight, "wrong-scheme.svg", "light").length).toBeGreaterThan(0);
	});

	test("generates theme-adaptive React TSX icon components that omit pill outlines and corner ticks at small sizes", () => {
		const tsx = renderPluginIconTsx("sample", "SampleIcon");
		expect(tsx).toContain("export function SampleIcon");
		expect(tsx).toContain('data-sample-icon=""');
		expect(tsx).toContain('compact ? "8 8 48 48" : "0 0 64 64"');
		expect(tsx).toContain("numericSize <= 24");
		expect(tsx).toContain("--semantic-color-background-surface");
		expect(tsx).toContain("currentColor");
		expect(tsx).not.toContain("stroke-linecap=");
	});

	test("repository icons and shipped plugin icons satisfy checkRepoIcons", () => {
		const repoRoot = resolve(import.meta.dir);
		expect(checkRepoIcons(repoRoot)).toEqual([]);
	});

	test("includes _default package fallback, plan checklist, isometric restic, lock keepass, subscriptions, themes, and powertoys icons", () => {
		const defaultSvg = renderMosaicIcon("_default", "light");
		const planSvg = renderMosaicIcon("plan", "light");
		const resticSvg = renderMosaicIcon("restic", "light");
		const keepassSvg = renderMosaicIcon("keepass", "light");
		const subscriptionsSvg = renderMosaicIcon("subscriptions", "light");
		const themesSvg = renderMosaicIcon("themes", "light");
		const powertoysSvg = renderMosaicIcon("powertoys", "light");

		expect(defaultSvg).toBe(resticSvg);

		expect(planSvg).toContain('<rect x="25" y="12" width="14" height="5" rx="2"/>');
		expect(resticSvg).toContain('<polygon points="32,13 49,22.5 49,41.5 32,51 15,41.5 15,22.5"/>');
		expect(resticSvg).toMatch(/<polygon points="[^"]+" fill="#[0-9A-F]{6}"\/>/);
		expect(keepassSvg).toContain('<path d="M22 27V21A10 10 0 0 1 42 21V27"/>');
		expect(subscriptionsSvg).toContain('<path d="M25 15V49M29 25H46M29 35H46M29 45H46"/>');
		expect(themesSvg).toContain('<path d="M14 23H50"/>');
		expect(powertoysSvg).toContain("M39.5 16.5A9.5 9.5");
	});
});
