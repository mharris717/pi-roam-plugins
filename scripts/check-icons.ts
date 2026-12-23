#!/usr/bin/env bun
/**
 * Enforces the dual-theme "Pi Mosaic & Wire" SVG icon specification codified in DESIGN.md:
 *  - Validates all 3 variants per icon (`assets/icons/<slug>.svg` adaptive,
 *    `assets/icons/light/<slug>.svg` static light, `assets/icons/dark/<slug>.svg` static dark).
 *  - Verifies Light icons have a light background (`#F7F7F5`) and dark lines (`#1D2330`),
 *    and Dark icons have a dark background (`#16181F`) and light lines (`#B8C4D6`).
 *  - Forbids `<defs>`, `id="..."`, `url(#...)`, `<script>`, `<image>`, `<filter>`, and `<text>`.
 *  - Ensures every implemented `plugins/<slug>` ships `icon.svg` matching `assets/icons/<slug>.svg`,
 *    ships `icon.tsx` when a `web` facet exists, and declares its mapped `roamManifestIcon`.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	ADAPTIVE_SVG_STYLE,
	DARK_ICON_THEME,
	DEFAULT_ICON_SLUG,
	ICON_ITEMS,
	type IconColorScheme,
	LIGHT_ICON_THEME,
} from "./generate-icons.ts";

export const MAX_ICON_BYTES = 2560;

const LIGHT_HEX = new Set<string>([
	LIGHT_ICON_THEME.tileBg.toUpperCase(),
	LIGHT_ICON_THEME.tileStroke.toUpperCase(),
	LIGHT_ICON_THEME.wireStroke.toUpperCase(),
	...Object.values(LIGHT_ICON_THEME.cells).map((h) => h.toUpperCase()),
]);

const DARK_HEX = new Set<string>([
	DARK_ICON_THEME.tileBg.toUpperCase(),
	DARK_ICON_THEME.tileStroke.toUpperCase(),
	DARK_ICON_THEME.wireStroke.toUpperCase(),
	...Object.values(DARK_ICON_THEME.cells).map((h) => h.toUpperCase()),
]);

const ALL_ALLOWED_HEX = new Set<string>([...LIGHT_HEX, ...DARK_HEX]);

const FORBIDDEN_PATTERNS: readonly [RegExp, string][] = [
	[/<defs\b/i, "forbidden <defs> element (icons must be inline-safe without IDs)"],
	[/\bid\s*=/i, "forbidden id=... attribute (causes DOM collisions when inlined)"],
	[/url\(\s*#/i, "forbidden url(#...) reference"],
	[/<(?:linearGradient|radialGradient|filter|mask|clipPath|script|image|text)\b/i, "forbidden SVG element"],
	[/<!--/, "XML comments should be omitted in production icon assets"],
];

const EXPECTED_ROOT = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none">`;

export function validateMosaicSvg(svg: string, label: string, scheme: IconColorScheme = "adaptive"): string[] {
	const errors: string[] = [];
	const bytes = Buffer.byteLength(svg, "utf8");
	if (bytes > MAX_ICON_BYTES) {
		errors.push(`${label}: exceeds ${MAX_ICON_BYTES}-byte budget (${bytes} bytes)`);
	}
	if (!svg.startsWith(EXPECTED_ROOT)) {
		errors.push(`${label}: must start with '${EXPECTED_ROOT}'`);
	}
	if (!svg.trimEnd().endsWith("</svg>")) {
		errors.push(`${label}: must end with '</svg>'`);
	}

	for (const [re, reason] of FORBIDDEN_PATTERNS) {
		if (re.test(svg)) {
			errors.push(`${label}: ${reason}`);
		}
	}

	if (scheme === "light") {
		if (/<style\b/i.test(svg)) errors.push(`${label}: static light SVG must not contain <style>`);
		const expectedTile = `<rect x="2" y="2" width="60" height="60" rx="14" fill="${LIGHT_ICON_THEME.tileBg}" stroke="${LIGHT_ICON_THEME.tileStroke}" stroke-width="1.5"/>`;
		const expectedWire = `<g stroke="${LIGHT_ICON_THEME.wireStroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">`;
		if (!svg.includes(expectedTile)) {
			errors.push(`${label}: missing light Layer 1 squircle tile (${LIGHT_ICON_THEME.tileBg} / ${LIGHT_ICON_THEME.tileStroke})`);
		}
		if (!svg.includes(expectedWire)) {
			errors.push(`${label}: missing dark-line Layer 3 wireframe (${LIGHT_ICON_THEME.wireStroke})`);
		}
		for (const [m] of svg.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)) {
			if (!LIGHT_HEX.has(m.toUpperCase())) {
				errors.push(`${label}: unapproved light-theme color ${m}`);
			}
		}
	} else if (scheme === "dark") {
		if (/<style\b/i.test(svg)) errors.push(`${label}: static dark SVG must not contain <style>`);
		const expectedTile = `<rect x="2" y="2" width="60" height="60" rx="14" fill="${DARK_ICON_THEME.tileBg}" stroke="${DARK_ICON_THEME.tileStroke}" stroke-width="1.5"/>`;
		const expectedWire = `<g stroke="${DARK_ICON_THEME.wireStroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">`;
		if (!svg.includes(expectedTile)) {
			errors.push(`${label}: missing dark Layer 1 squircle tile (${DARK_ICON_THEME.tileBg} / ${DARK_ICON_THEME.tileStroke})`);
		}
		if (!svg.includes(expectedWire)) {
			errors.push(`${label}: missing light-line Layer 3 wireframe (${DARK_ICON_THEME.wireStroke})`);
		}
		for (const [m] of svg.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)) {
			if (!DARK_HEX.has(m.toUpperCase())) {
				errors.push(`${label}: unapproved dark-theme color ${m}`);
			}
		}
	} else {
		if (!svg.includes(ADAPTIVE_SVG_STYLE)) {
			errors.push(`${label}: missing canonical light/dark adaptive <style> token block`);
		}
		if (!svg.includes(`fill="var(--pmw-bg, ${LIGHT_ICON_THEME.tileBg})"`)) {
			errors.push(`${label}: adaptive Layer 1 tile must default to light background (${LIGHT_ICON_THEME.tileBg})`);
		}
		if (!svg.includes(`stroke="var(--pmw-wire, ${LIGHT_ICON_THEME.wireStroke})"`)) {
			errors.push(`${label}: adaptive Layer 3 wireframe must default to dark lines (${LIGHT_ICON_THEME.wireStroke})`);
		}
		for (const [m] of svg.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)) {
			if (!ALL_ALLOWED_HEX.has(m.toUpperCase())) {
				errors.push(`${label}: unapproved color token ${m} (see DESIGN.md Section 1)`);
			}
		}
	}

	const rectCells = [...svg.matchAll(/<rect\b[^>]*\brx="0\.8"[^>]*\bfill="([^"]+)"\s*\/>/g)];
	const polyCells = [...svg.matchAll(/^\s*<polygon\b[^>]*\bpoints="[^"]+"[^>]*\bfill="([^"]+)"\s*\/>/gm)];
	if (rectCells.length + polyCells.length === 0) {
		errors.push(
			`${label}: must contain at least one Layer 4 Pi Mosaic cell (<rect ... rx="0.8"/> or perspective <polygon ... fill="..."/>)`,
		);
	}

	return errors;
}

export function checkRepoIcons(repoRoot: string): string[] {
	const errors: string[] = [];
	const manifestPath = join(repoRoot, "assets", "icons", "manifest.json");
	if (!existsSync(manifestPath)) {
		return [`Missing assets/icons/manifest.json (run: bun run sync:icons)`];
	}

	const contactSheetPath = join(repoRoot, "assets", "icons", "contact-sheet.svg");
	if (!existsSync(contactSheetPath)) {
		errors.push(`Missing assets/icons/contact-sheet.svg (run: bun run sync:icons)`);
	}

	const bySlug = new Map(ICON_ITEMS.map((i) => [i.slug, i]));

	for (const item of ICON_ITEMS) {
		const variants: readonly [string, IconColorScheme][] = [
			[item.assetPath, "adaptive"],
			[item.lightAssetPath, "light"],
			[item.darkAssetPath, "dark"],
		];
		for (const [relPath, scheme] of variants) {
			const fullPath = join(repoRoot, relPath);
			if (!existsSync(fullPath)) {
				errors.push(`Missing icon asset: ${relPath}`);
				continue;
			}
			const svg = readFileSync(fullPath, "utf8");
			errors.push(...validateMosaicSvg(svg, relPath, scheme));
		}
	}

	const defaultVariants: readonly [string, IconColorScheme][] = [
		[`assets/icons/${DEFAULT_ICON_SLUG}.svg`, "adaptive"],
		[`assets/icons/light/${DEFAULT_ICON_SLUG}.svg`, "light"],
		[`assets/icons/dark/${DEFAULT_ICON_SLUG}.svg`, "dark"],
	];
	for (const [relPath, scheme] of defaultVariants) {
		const fullPath = join(repoRoot, relPath);
		if (!existsSync(fullPath)) {
			errors.push(`Missing default icon asset: ${relPath}`);
			continue;
		}
		const svg = readFileSync(fullPath, "utf8");
		errors.push(...validateMosaicSvg(svg, relPath, scheme));
	}

	const pluginsDir = join(repoRoot, "plugins");
	if (existsSync(pluginsDir)) {
		const slugs = readdirSync(pluginsDir, { withFileTypes: true })
			.filter((d) => d.isDirectory() && !d.name.startsWith("."))
			.map((d) => d.name)
			.sort();

		for (const slug of slugs) {
			const pluginDir = join(pluginsDir, slug);
			const pluginIconSvg = join(pluginDir, "icon.svg");
			if (!existsSync(pluginIconSvg)) {
				errors.push(`plugins/${slug}: missing icon.svg (copy from assets/icons/${slug}.svg)`);
			} else {
				const svg = readFileSync(pluginIconSvg, "utf8");
				errors.push(...validateMosaicSvg(svg, `plugins/${slug}/icon.svg`, "adaptive"));
				const slugIconPath = join(repoRoot, "assets", "icons", `${slug}.svg`);
				const canonicalPath = existsSync(slugIconPath)
					? slugIconPath
					: join(repoRoot, "assets", "icons", `${DEFAULT_ICON_SLUG}.svg`);
				if (existsSync(canonicalPath)) {
					const canonical = readFileSync(canonicalPath, "utf8");
					if (svg !== canonical) {
						errors.push(`plugins/${slug}/icon.svg differs from canonical ${canonicalPath}`);
					}
				}
			}

			const hasWeb =
				existsSync(join(pluginDir, "web.tsx")) ||
				existsSync(join(pluginDir, "web.ts")) ||
				existsSync(join(pluginDir, "src", "web.tsx"));
			if (hasWeb && !existsSync(join(pluginDir, "icon.tsx"))) {
				errors.push(`plugins/${slug}: web facet present but missing plugins/${slug}/icon.tsx React component`);
			}

			const manifestItem = bySlug.get(slug);
			const pluginJsonPath = join(pluginDir, "plugin.json");
			if (manifestItem?.roamManifestIcon && existsSync(pluginJsonPath)) {
				const pj = JSON.parse(readFileSync(pluginJsonPath, "utf8")) as { icon?: string };
				if (pj.icon !== manifestItem.roamManifestIcon) {
					errors.push(
						`plugins/${slug}/plugin.json: expected "icon": "${manifestItem.roamManifestIcon}" per DESIGN.md, got "${pj.icon ?? ""}"`,
					);
				}
			}
		}
	}

	return errors;
}

if (import.meta.main) {
	const repoRoot = resolve(import.meta.dir, "..");
	const errors = checkRepoIcons(repoRoot);
	if (errors.length > 0) {
		console.error("Pi Mosaic & Wire icon check failed:");
		for (const err of errors) console.error(`  - ${err}`);
		process.exit(1);
	}
	console.log(
		`All Pi Mosaic & Wire icon checks passed (${ICON_ITEMS.length} adaptive + ${ICON_ITEMS.length} light + ${ICON_ITEMS.length} dark SVGs verified).`,
	);
}
