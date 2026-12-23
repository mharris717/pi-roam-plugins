#!/usr/bin/env bun
/**
 * Enforces the "Pi Mosaic & Wire" SVG icon specification codified in DESIGN.md:
 *  - Every roadmap & brand asset in `assets/icons/manifest.json` exists and passes geometry/token rules.
 *  - Zero `<defs>`, `id="..."`, `url(#...)`, `<style>`, `<script>`, `<image>`, `<filter>`, or `<text>` tags.
 *  - Only palette-approved Elanor/Mosaic hex colors appear in icon files.
 *  - Every implemented plugin in `plugins/<slug>` ships `icon.svg` matching `assets/icons/<slug>.svg`,
 *    ships `icon.tsx` when a `web` facet exists, and uses a valid `roamManifestIcon` in `plugin.json`.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ICON_ITEMS, MOSAIC_PALETTE, TILE_BG, TILE_STROKE, WIRE_STROKE } from "./generate-icons.ts";

export const MAX_ICON_BYTES = 2048;

const ALLOWED_HEX = new Set<string>([
	TILE_BG.toUpperCase(),
	TILE_STROKE.toUpperCase(),
	WIRE_STROKE.toUpperCase(),
	...Object.values(MOSAIC_PALETTE).map((h) => h.toUpperCase()),
]);

const FORBIDDEN_PATTERNS: readonly [RegExp, string][] = [
	[/<defs\b/i, "forbidden <defs> element (icons must be inline-safe without IDs)"],
	[/\bid\s*=/i, "forbidden id=... attribute (causes DOM collisions when inlined)"],
	[/url\(\s*#/i, "forbidden url(#...) reference"],
	[/<(?:linearGradient|radialGradient|filter|mask|clipPath|style|script|image|text)\b/i, "forbidden SVG element"],
	[/<!--/, "XML comments should be omitted in production icon assets"],
];

const EXPECTED_ROOT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">`;
const EXPECTED_TILE = `<rect x="2" y="2" width="60" height="60" rx="14" fill="${TILE_BG}" stroke="${TILE_STROKE}" stroke-width="1.5"/>`;
const EXPECTED_CROSSHAIRS = `<path d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51" stroke="${TILE_STROKE}" stroke-width="1.2" stroke-linecap="round"/>`;
const EXPECTED_WIRE_GROUP = `<g stroke="${WIRE_STROKE}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">`;

export function validateMosaicSvg(svg: string, label: string): string[] {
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
	if (!svg.includes(EXPECTED_TILE)) {
		errors.push(`${label}: missing standard Layer 1 squircle tile (${EXPECTED_TILE})`);
	}
	if (!svg.includes(EXPECTED_CROSSHAIRS)) {
		errors.push(`${label}: missing standard Layer 2 blueprint registration crosshairs`);
	}
	if (!svg.includes(EXPECTED_WIRE_GROUP)) {
		errors.push(`${label}: missing standard Layer 3 structural wireframe group`);
	}

	for (const [re, reason] of FORBIDDEN_PATTERNS) {
		if (re.test(svg)) {
			errors.push(`${label}: ${reason}`);
		}
	}

	const cellMatches = [...svg.matchAll(/<rect\b[^>]*\brx="0\.8"[^>]*\bfill="(#[0-9A-Fa-f]{6})"\s*\/>/g)];
	if (cellMatches.length === 0) {
		errors.push(`${label}: must contain at least one Layer 4 Pi Mosaic cell (<rect ... rx="0.8" fill="#..."/>)`);
	}

	const hexMatches = [...svg.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map((m) => m[0].toUpperCase());
	for (const hex of hexMatches) {
		if (!ALLOWED_HEX.has(hex)) {
			errors.push(`${label}: unapproved color token ${hex} (see DESIGN.md Section 1)`);
		}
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
		const svgPath = join(repoRoot, item.assetPath);
		if (!existsSync(svgPath)) {
			errors.push(`Missing roadmap icon asset: ${item.assetPath}`);
			continue;
		}
		const svg = readFileSync(svgPath, "utf8");
		errors.push(...validateMosaicSvg(svg, item.assetPath));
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
				errors.push(...validateMosaicSvg(svg, `plugins/${slug}/icon.svg`));
				const canonicalPath = join(repoRoot, "assets", "icons", `${slug}.svg`);
				if (existsSync(canonicalPath)) {
					const canonical = readFileSync(canonicalPath, "utf8");
					if (svg !== canonical) {
						errors.push(`plugins/${slug}/icon.svg differs from canonical assets/icons/${slug}.svg`);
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
	console.log(`All Pi Mosaic & Wire icon checks passed (${ICON_ITEMS.length} catalog icons verified).`);
}
