import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { checkRepoIcons, validateMosaicSvg } from "./scripts/check-icons.ts";
import { ICON_ITEMS, renderMosaicIcon, renderPluginIconTsx } from "./scripts/generate-icons.ts";

describe("Pi Mosaic & Wire icon specification", () => {
	test("every generated roadmap & brand icon passes all structural and palette rules", () => {
		expect(ICON_ITEMS.length).toBe(20);
		for (const item of ICON_ITEMS) {
			const svg = renderMosaicIcon(item.slug);
			expect(validateMosaicSvg(svg, item.assetPath)).toEqual([]);
		}
	});

	test("rejects forbidden <defs>/id attributes, unapproved colors, and missing mosaic cells", () => {
		const valid = renderMosaicIcon("sample");

		const withId = valid.replace(`<g stroke=`, `<g id="bad" stroke=`);
		expect(validateMosaicSvg(withId, "bad-id.svg").some((e) => e.includes("id="))).toBe(true);

		const withOffPaletteHex = valid.replace("#F08F88", "#FF00FF");
		expect(validateMosaicSvg(withOffPaletteHex, "bad-hex.svg").some((e) => e.includes("#FF00FF"))).toBe(true);

		const withoutCells = valid.replaceAll('rx="0.8"', 'rx="2"');
		expect(validateMosaicSvg(withoutCells, "no-cells.svg").some((e) => e.includes("Layer 4 Pi Mosaic cell"))).toBe(true);
	});

	test("generates clean React TSX icon components without forbidden host imports", () => {
		const tsx = renderPluginIconTsx("sample", "SampleIcon");
		expect(tsx).toContain("export function SampleIcon");
		expect(tsx).toContain('data-sample-icon=""');
		expect(tsx).toContain("strokeLinecap=");
		expect(tsx).not.toContain("stroke-linecap=");
	});

	test("repository icons and shipped plugin icons satisfy checkRepoIcons", () => {
		const repoRoot = resolve(import.meta.dir);
		expect(checkRepoIcons(repoRoot)).toEqual([]);
	});
});
