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
		expect(ICON_ITEMS.length).toBe(21);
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

	test("generates theme-adaptive React TSX icon components using Elanor & PMW CSS tokens", () => {
		const tsx = renderPluginIconTsx("sample", "SampleIcon");
		expect(tsx).toContain("export function SampleIcon");
		expect(tsx).toContain('data-sample-icon=""');
		expect(tsx).toContain("--semantic-color-background-surface");
		expect(tsx).toContain("--semantic-color-text-primary");
		expect(tsx).not.toContain("stroke-linecap=");
	});

	test("repository icons and shipped plugin icons satisfy checkRepoIcons", () => {
		const repoRoot = resolve(import.meta.dir);
		expect(checkRepoIcons(repoRoot)).toEqual([]);
	});
});
