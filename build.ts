#!/usr/bin/env bun
/**
 * Generates the static GitHub Pages catalog site into ./docs.
 *
 * Follows DESIGN.md and a taoofmac.com-style responsive editorial grid:
 *  - Full-bleed (`100%` width) top navigation bar and site footer.
 *  - Centered central reading column (`--col-prose: 42rem` / ~62ch) for mastheads and running prose.
 *  - Symmetric outset columns (`--col-media: 56rem` for screenshots, diagrams & tables;
 *    `--col-wide: 68rem` for multi-column plugin tile grids and specimen sheets) centered on the same axis.
 *  - Pure system-default Light/Dark awareness (`color-scheme: light dark` + `@media (prefers-color-scheme: dark)`).
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { marked } from "marked";
import {
	DARK_ICON_THEME,
	DEFAULT_ICON_SLUG,
	ICON_ITEMS,
	LIGHT_ICON_THEME,
	renderMosaicGlyphInner,
	renderMosaicIconInner,
	TIER_COLOR_TOKEN,
} from "./scripts/generate-icons.ts";
import type { Catalog, CatalogEntry, CatalogPerson } from "./scripts/sync-catalog.ts";

const ROOT = resolve(import.meta.dir);
const OUT = join(ROOT, "docs");
const SITE_URL = "https://rcarmo.github.io/pi-roam-plugins";
const REPO_URL = "https://github.com/rcarmo/pi-roam-plugins";

const catalog = JSON.parse(readFileSync(join(ROOT, "catalog.json"), "utf8")) as Catalog;
const shippedSlugs = new Set(catalog.plugins.map((p) => p.slug));
const iconBySlug = new Map(ICON_ITEMS.map((i) => [i.slug, i]));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "plugins"), { recursive: true });
mkdirSync(join(OUT, "design"), { recursive: true });
mkdirSync(join(OUT, "assets", "og"), { recursive: true });
writeFileSync(join(OUT, ".nojekyll"), "");
writeFileSync(join(OUT, "catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`);

cpSync(join(ROOT, "assets", "icons"), join(OUT, "assets", "icons"), { recursive: true });
if (existsSync(join(ROOT, "assets", "screenshots"))) {
	cpSync(join(ROOT, "assets", "screenshots"), join(OUT, "assets", "screenshots"), { recursive: true });
}

function esc(text: string): string {
	return String(text ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

/** Inlines an adaptive SVG using `--pmw-*` CSS variables set on `:root` (frameless at `<= 24px`). */
function inlineIcon(slug: string, size: number, cls = "icon-svg"): string {
	const targetSlug = ICON_ITEMS.some((i) => i.slug === slug) ? slug : DEFAULT_ICON_SLUG;
	const compact = size <= 24;
	const vb = compact ? "8 8 48 48" : "0 0 64 64";
	const inner = compact ? renderMosaicGlyphInner(targetSlug, "adaptive") : renderMosaicIconInner(targetSlug, "adaptive");
	return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${size}" height="${size}" fill="none" aria-hidden="true">\n${inner}\n</svg>`;
}

/** Post-processes rendered Markdown HTML so tables scroll/outset cleanly and site-absolute asset URLs resolve locally. */
function postProcessMarkdownHtml(html: string, rootRel: string): string {
	return html
		.replaceAll(`${SITE_URL}/assets/`, `${rootRel}assets/`)
		.replace(/<table>([\s\S]*?)<\/table>/g, '<div class="table-wrap"><table>$1</table></div>');
}

const OCTOCAT_SVG = `<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`;

function personLink(p: CatalogPerson, dim = false): string {
	return `<a href="${esc(p.url)}" target="_blank" rel="noopener" class="person-link${dim ? " dim" : ""}">${OCTOCAT_SVG}@${esc(p.login)}</a>`;
}

function personChip(p: CatalogPerson, dim = false): string {
	return `<span class="person-chip${dim ? " dim" : ""}">${OCTOCAT_SVG}@${esc(p.login)}</span>`;
}

function ownerLinksRow(entry: CatalogEntry): string {
	if (!entry.owner) return "";
	const parts = [personLink(entry.owner)];
	for (const c of entry.contributors ?? []) parts.push(personLink(c, true));
	return `<div class="owner-row">${parts.join("")}</div>`;
}

function ownerChipsRow(entry: CatalogEntry): string {
	if (!entry.owner) return "";
	const parts = [personChip(entry.owner)];
	for (const c of entry.contributors ?? []) parts.push(personChip(c, true));
	return `<div class="owner-row">${parts.join("")}</div>`;
}

function ogSvg(title: string, subtitle: string, meta: string, iconSlug = "brand"): string {
	const safeIcon =
		iconSlug === "brand" || ICON_ITEMS.some((i) => i.slug === iconSlug) ? iconSlug : DEFAULT_ICON_SLUG;
	const iconInner = renderMosaicIconInner(safeIcon, "adaptive");
	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640" fill="none">
  <style>
    :root {
      color-scheme: light dark;
      --og-bg: #F6F6F3; --og-card: #FFFFFF; --og-well: #F4F4F0; --og-border: #E2E2DE;
      --og-fg: #171716; --og-muted: #575752; --og-subtle: #767670; --og-code: #2C6785;
      --pmw-bg: ${LIGHT_ICON_THEME.tileBg}; --pmw-frame: ${LIGHT_ICON_THEME.tileStroke}; --pmw-wire: ${LIGHT_ICON_THEME.wireStroke};
      --pmw-coral: ${LIGHT_ICON_THEME.cells.coral}; --pmw-blue: ${LIGHT_ICON_THEME.cells.blue};
      --pmw-yellow: ${LIGHT_ICON_THEME.cells.yellow}; --pmw-cyan: ${LIGHT_ICON_THEME.cells.cyan};
      --pmw-green: ${LIGHT_ICON_THEME.cells.green}; --pmw-violet: ${LIGHT_ICON_THEME.cells.violet}; --pmw-claw: ${LIGHT_ICON_THEME.cells.claw};
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --og-bg: #161615; --og-card: #20201F; --og-well: #1B1B1A; --og-border: #2E2E2C;
        --og-fg: #F2F2EE; --og-muted: #A8A8A2; --og-subtle: #7E7E78; --og-code: #83CCD2;
        --pmw-bg: ${DARK_ICON_THEME.tileBg}; --pmw-frame: ${DARK_ICON_THEME.tileStroke}; --pmw-wire: ${DARK_ICON_THEME.wireStroke};
        --pmw-coral: ${DARK_ICON_THEME.cells.coral}; --pmw-blue: ${DARK_ICON_THEME.cells.blue};
        --pmw-yellow: ${DARK_ICON_THEME.cells.yellow}; --pmw-cyan: ${DARK_ICON_THEME.cells.cyan};
        --pmw-green: ${DARK_ICON_THEME.cells.green}; --pmw-violet: ${DARK_ICON_THEME.cells.violet}; --pmw-claw: ${DARK_ICON_THEME.cells.claw};
      }
    }
  </style>
  <rect width="1280" height="640" fill="var(--og-bg)"/>
  <rect x="44" y="44" width="1192" height="552" rx="22" fill="var(--og-card)" stroke="var(--og-border)" stroke-width="1.5"/>
  <path d="M72 86V72H86M1208 86V72H1194M72 554V568H86M1208 554V568H1194" stroke="var(--og-subtle)" stroke-width="1.5" stroke-linecap="round"/>
  <g transform="translate(104, 128) scale(1.75)">
${iconInner}
  </g>
  <text x="104" y="324" fill="var(--og-fg)" font-family="Iowan Old Style, Palatino Linotype, Charter, Georgia, serif" font-size="60" font-weight="400">${esc(title)}</text>
  <text x="104" y="384" fill="var(--og-muted)" font-family="Iowan Old Style, Palatino Linotype, Charter, Georgia, serif" font-size="27">${esc(subtitle.slice(0, 82))}${subtitle.length > 82 ? "…" : ""}</text>
  <rect x="104" y="458" width="1072" height="62" rx="10" fill="var(--og-well)" stroke="var(--og-border)"/>
  <text x="130" y="497" fill="var(--og-code)" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="22">${esc(meta)}</text>
</svg>
`;
}

const CSS = `:root {
  color-scheme: light dark;

  --font-serif: "Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif;
  --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif;
  --font-mono: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;

  /* Responsive symmetric column tiers (taoofmac.com-style central prose + outset media/tiles + full-bleed bars) */
  --gutter: clamp(1.25rem, 4vw, 2.5rem);
  --col-prose: 42rem;
  --col-media: 56rem;
  --col-wide: 68rem;

  /* Light baseline (warm paper + crisp graphite ink) */
  --bg: #fcfcfa;
  --surface: #f4f4f0;
  --card: #ffffff;
  --border: #e3e3de;
  --border-strong: #c5c5bd;
  --fg: #171716;
  --muted: #575752;
  --subtle: #767670;
  --link-rule: #b8c7d4;
  --link-hover: #2c6785;

  --pmw-bg: ${LIGHT_ICON_THEME.tileBg};
  --pmw-frame: ${LIGHT_ICON_THEME.tileStroke};
  --pmw-wire: ${LIGHT_ICON_THEME.wireStroke};
  --pmw-coral: ${LIGHT_ICON_THEME.cells.coral};
  --pmw-blue: ${LIGHT_ICON_THEME.cells.blue};
  --pmw-yellow: ${LIGHT_ICON_THEME.cells.yellow};
  --pmw-cyan: ${LIGHT_ICON_THEME.cells.cyan};
  --pmw-green: ${LIGHT_ICON_THEME.cells.green};
  --pmw-violet: ${LIGHT_ICON_THEME.cells.violet};
  --pmw-claw: ${LIGHT_ICON_THEME.cells.claw};
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161615;
    --surface: #1d1d1c;
    --card: #20201f;
    --border: #2e2e2c;
    --border-strong: #484844;
    --fg: #f2f2ee;
    --muted: #a8a8a2;
    --subtle: #7e7e78;
    --link-rule: #3c5263;
    --link-hover: #83ccd2;

    --pmw-bg: ${DARK_ICON_THEME.tileBg};
    --pmw-frame: ${DARK_ICON_THEME.tileStroke};
    --pmw-wire: ${DARK_ICON_THEME.wireStroke};
    --pmw-coral: ${DARK_ICON_THEME.cells.coral};
    --pmw-blue: ${DARK_ICON_THEME.cells.blue};
    --pmw-yellow: ${DARK_ICON_THEME.cells.yellow};
    --pmw-cyan: ${DARK_ICON_THEME.cells.cyan};
    --pmw-green: ${DARK_ICON_THEME.cells.green};
    --pmw-violet: ${DARK_ICON_THEME.cells.violet};
    --pmw-claw: ${DARK_ICON_THEME.cells.claw};
  }
}

*, *::before, *::after { box-sizing: border-box; }

html {
  font-size: 16px;
  -webkit-text-size-adjust: 100%;
}

body {
  margin: 0;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  font-family: var(--font-serif);
  font-size: 1.125rem;
  line-height: 1.5;
  background: var(--bg);
  color: var(--fg);
  font-kerning: normal;
  font-variant-ligatures: common-ligatures contextual;
  font-variant-numeric: oldstyle-nums proportional-nums;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

a {
  color: inherit;
  text-decoration: underline;
  text-decoration-color: var(--link-rule);
  text-decoration-thickness: 1px;
  text-underline-offset: 0.18em;
  transition: color 0.14s ease, text-decoration-color 0.14s ease;
}
a:hover {
  color: var(--link-hover);
  text-decoration-color: currentColor;
}

pre, code {
  font-family: var(--font-mono);
  font-variant-numeric: lining-nums tabular-nums;
}
code {
  font-size: 0.82em;
  background: var(--surface);
  border: 1px solid var(--border);
  padding: 0.08rem 0.34rem;
  border-radius: 4px;
}
pre code {
  background: transparent;
  border: 0;
  padding: 0;
  font-size: 0.84rem;
}
pre {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 0.9rem 1.05rem;
  overflow-x: auto;
  line-height: 1.45;
  margin: 1rem auto 1.35rem;
}

/* Full-bleed header & footer bars with centered wide inner containers */
.topbar {
  width: 100%;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.topbar-inner {
  width: min(var(--col-wide), calc(100% - 2 * var(--gutter)));
  margin-inline: auto;
  padding-block: 0.9rem;
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  align-items: center;
  justify-content: space-between;
}
.brand-link {
  display: inline-flex;
  align-items: center;
  gap: 0.68rem;
  font-family: var(--font-serif);
  font-size: 1.15rem;
  font-weight: 400;
  text-decoration: none;
}
.brand-link:hover { color: var(--fg); }
.nav-links {
  display: flex;
  flex-wrap: wrap;
  gap: 1.35rem;
  font-family: var(--font-sans);
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.065em;
  text-transform: uppercase;
}
.nav-links a {
  color: var(--muted);
  text-decoration: none;
}
.nav-links a:hover, .nav-links a.active {
  color: var(--fg);
}

/* Full-width main canvas allowing children to choose prose, media-outset, wide-outset, or full-bleed tracks */
main {
  flex: 1;
  width: 100%;
  padding-block: 2.5rem 4.5rem;
}

.col-prose {
  width: min(var(--col-prose), calc(100% - 2 * var(--gutter)));
  margin-inline: auto;
}

.col-media {
  width: min(var(--col-media), calc(100% - 2 * var(--gutter)));
  margin-inline: auto;
}

.col-wide {
  width: min(var(--col-wide), calc(100% - 2 * var(--gutter)));
  margin-inline: auto;
}

.topical {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  font-family: var(--font-sans);
  font-size: 0.73rem;
  font-weight: 600;
  letter-spacing: 0.075em;
  text-transform: uppercase;
  color: var(--subtle);
  margin-bottom: 0.55rem;
}
.mosaic-pips {
  display: inline-flex;
  gap: 2px;
}
.mosaic-pips span {
  width: 7px;
  height: 7px;
  border-radius: 1.2px;
  display: inline-block;
}

/* Centered editorial masthead / hero in the central prose column */
.hero {
  padding-bottom: 1.85rem;
  border-bottom: 1px solid var(--border);
}
.hero-head {
  display: flex;
  gap: 1.25rem;
  align-items: flex-start;
}
.hero h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(1.9rem, 3.2vw, 2.45rem);
  font-weight: 400;
  line-height: 1.15;
}
.hero p {
  margin: 0.65rem 0 0;
  color: var(--muted);
  font-size: 1.08rem;
  line-height: 1.48;
}

.cmd-row {
  margin-top: 1.25rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  align-items: center;
}
.cmd-box {
  flex: 1;
  min-width: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 9px;
  padding: 0.58rem 0.85rem;
  font-family: var(--font-mono);
  font-size: 0.82rem;
  font-variant-numeric: lining-nums tabular-nums;
}
.cmd-box > span {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.45;
}
.copy-btn {
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--fg);
  font-family: var(--font-sans);
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.065em;
  text-transform: uppercase;
  padding: 0.3rem 0.65rem;
  border-radius: 6px;
  cursor: pointer;
  flex-shrink: 0;
}
.copy-btn:hover { border-color: var(--border-strong); }

.stats-bar {
  margin-top: 1rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  font-family: var(--font-sans);
  font-size: 0.73rem;
  font-weight: 550;
  letter-spacing: 0.04em;
  color: var(--subtle);
  font-variant-numeric: lining-nums tabular-nums;
}
.stat-pill {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 0.18rem 0.68rem;
}

/* Outset search & topical filter controls (--col-wide) */
.toolbar {
  margin-block: 2rem 1.5rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
}
.search {
  flex: 1;
  min-width: min(240px, 100%);
  padding: 0.62rem 0.9rem;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--fg);
  font-family: var(--font-sans);
  font-size: 0.9rem;
}
.search:focus {
  outline: 1.5px solid var(--border-strong);
  outline-offset: 1px;
}
.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.32rem;
}
.filter-pill {
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--muted);
  font-family: var(--font-sans);
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.065em;
  text-transform: uppercase;
  font-variant-numeric: lining-nums tabular-nums;
  padding: 0.4rem 0.66rem;
  border-radius: 7px;
  cursor: pointer;
}
.filter-pill.active, .filter-pill:hover {
  color: var(--fg);
  border-color: var(--border-strong);
  background: var(--surface);
}

.section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  margin-block: 2.4rem 1rem;
  padding-bottom: 0.55rem;
  border-bottom: 1px solid var(--border);
}
.section-head h2 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 1.55rem;
  font-weight: 400;
  line-height: 1.2;
}
.section-head .section-note {
  font-family: var(--font-sans);
  font-size: 0.73rem;
  font-weight: 600;
  letter-spacing: 0.065em;
  text-transform: uppercase;
  color: var(--subtle);
}

/* Outset catalog tile grid (--col-wide, extending symmetrically past --col-prose) */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
  gap: 1rem;
}
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 13px;
  padding: 1.2rem 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.68rem;
  min-width: 0;
  transition: border-color 0.14s ease;
}
.card:hover {
  border-color: var(--border-strong);
}
.card.roadmap-card {
  border-style: dashed;
}
.card-top {
  display: flex;
  gap: 0.85rem;
  align-items: flex-start;
  min-width: 0;
}
.icon-svg {
  flex-shrink: 0;
  display: block;
}
.card-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.45rem;
}
.card-title {
  font-family: var(--font-serif);
  font-size: 1.18rem;
  font-weight: 400;
  line-height: 1.22;
  text-decoration: none;
}
.card-title:hover {
  text-decoration: underline;
}
.version-pill, .tier-badge, .facet-pill, .tag {
  font-family: var(--font-sans);
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  font-variant-numeric: lining-nums tabular-nums;
  padding: 0.12rem 0.44rem;
  border-radius: 4px;
}
.tier-badge {
  text-transform: uppercase;
}
.version-pill {
  font-family: var(--font-mono);
  letter-spacing: 0;
  background: color-mix(in srgb, var(--pmw-green) 15%, transparent);
  color: var(--pmw-green);
}
.facet-pill {
  font-family: var(--font-mono);
  letter-spacing: 0;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--muted);
  text-decoration: none;
}
.tag {
  letter-spacing: 0.02em;
  background: color-mix(in srgb, var(--pmw-blue) 13%, transparent);
  color: var(--pmw-blue);
}
.card-sub {
  font-family: var(--font-mono);
  font-size: 0.76rem;
  color: var(--subtle);
  margin-top: 0.15rem;
  overflow-wrap: anywhere;
}
.card-desc {
  font-family: var(--font-serif);
  font-size: 0.98rem;
  line-height: 1.44;
  color: var(--muted);
  margin: 0;
}
.meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  align-items: center;
  margin-top: auto;
}

.owner-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.35rem;
}
.person-link, .person-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  font-family: var(--font-sans);
  font-size: 0.72rem;
  font-weight: 550;
  color: var(--muted);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 0.1rem 0.5rem;
  text-decoration: none;
}
.person-link:hover {
  color: var(--fg);
  border-color: var(--border-strong);
  text-decoration: none;
}
.person-link.dim, .person-chip.dim {
  opacity: 0.75;
}

/* Editorial prose container: central --col-prose column with symmetric --col-media breakouts for images & tables */
.prose {
  width: 100%;
}
.prose > * {
  width: min(var(--col-prose), calc(100% - 2 * var(--gutter)));
  margin-inline: auto;
}
.prose h1, .prose h2, .prose h3, .prose h4 {
  font-family: var(--font-serif);
  font-weight: 400;
  line-height: 1.2;
  letter-spacing: normal;
  margin-top: 2em;
  margin-bottom: 0.45em;
}
.prose h1 { font-size: 2.05rem; margin-top: 0.4em; }
.prose h2 { font-size: 1.5rem; border-bottom: 1px solid var(--border); padding-bottom: 0.3rem; }
.prose h3 { font-size: 1.22rem; font-style: italic; }
.prose p, .prose ul, .prose ol {
  line-height: 1.5;
  margin-block: 0.85rem;
}
.prose li + li {
  margin-top: 0.35rem;
}
.prose hr {
  border: 0;
  border-top: 1px solid var(--border);
  margin-block: 2.2rem;
}

/* Symmetric outset figures, screenshots, diagrams & tables (taoofmac.com breakout rhythm) */
.prose > figure,
.prose > .table-wrap,
.prose > p:has(> img:only-child),
.prose > p:has(> a:only-child > img:only-child) {
  width: min(var(--col-media), calc(100% - 2 * var(--gutter)));
  margin-inline: auto;
  margin-block: 1.65rem;
}
.prose img {
  display: block;
  max-width: 100%;
  height: auto;
  margin-inline: auto;
  border-radius: 12px;
  border: 1px solid var(--border);
}

.table-wrap {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.prose table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-sans);
  font-size: 0.84rem;
  line-height: 1.4;
  font-variant-numeric: lining-nums tabular-nums;
}
.prose th, .prose td {
  border-bottom: 1px solid var(--border);
  padding: 0.52rem 0.65rem;
  text-align: left;
  vertical-align: top;
}
.prose th {
  font-size: 0.7rem;
  font-weight: 650;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--subtle);
  background: var(--surface);
}

.prose > .sheet-preview,
.sheet-preview {
  display: block;
  width: min(var(--col-wide), calc(100% - 2 * var(--gutter)));
  max-width: none;
  height: auto;
  margin: 1.75rem auto 2.25rem;
  border-radius: 14px;
  border: 1px solid var(--border);
}

.back-nav {
  margin-block: 0 1.15rem;
  font-family: var(--font-sans);
  font-size: 0.76rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.back-nav a {
  color: var(--muted);
  text-decoration: none;
}
.back-nav a:hover { color: var(--fg); }

/* Full-bleed footer matching .topbar */
.site-footer {
  width: 100%;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.site-footer-inner {
  width: min(var(--col-wide), calc(100% - 2 * var(--gutter)));
  margin-inline: auto;
  padding-block: 1.5rem 2.25rem;
  font-family: var(--font-sans);
  color: var(--subtle);
  font-size: 0.78rem;
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  justify-content: space-between;
}

@media (max-width: 640px) {
  body { font-size: 1.0625rem; }
  .hero-head { flex-direction: column; }
}
`;

writeFileSync(join(OUT, "assets", "style.css"), CSS);
writeFileSync(
	join(OUT, "assets", "og", "index.svg"),
	ogSvg("pi-roam-plugins", "Community & operator plugins for Pi Roam", catalog.source, "brand"),
);
writeFileSync(
	join(OUT, "assets", "og", "design.svg"),
	ogSvg(
		"Pi Mosaic & Wire",
		"Dual-scheme design system, typography & 64×64 SVG icon rules",
		"DESIGN.md · Light & Dark System Defaults",
		"brand",
	),
);

function renderShell(opts: {
	title: string;
	description: string;
	ogImage: string;
	rootRel: string;
	activeNav: "catalog" | "design";
	body: string;
}): string {
	const r = opts.rootRel;
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${esc(opts.title)}</title>
  <meta name="description" content="${esc(opts.description)}"/>
  <meta property="og:title" content="${esc(opts.title)}"/>
  <meta property="og:description" content="${esc(opts.description)}"/>
  <meta property="og:image" content="${SITE_URL}/${esc(opts.ogImage)}"/>
  <link rel="icon" type="image/svg+xml" href="${r}assets/icons/brand.svg"/>
  <link rel="stylesheet" href="${r}assets/style.css"/>
</head>
<body>
  <header class="topbar">
    <nav class="topbar-inner" aria-label="Site navigation">
      <a class="brand-link" href="${r}">
        ${inlineIcon("brand", 32)}
        <span>pi-roam-plugins</span>
      </a>
      <div class="nav-links">
        <a href="${r}" class="${opts.activeNav === "catalog" ? "active" : ""}">Catalog</a>
        <a href="${r}#roadmap">Roadmap</a>
        <a href="${r}design/" class="${opts.activeNav === "design" ? "active" : ""}">Design</a>
        <a href="${r}catalog.json">JSON</a>
        <a href="${REPO_URL}">GitHub</a>
      </div>
    </nav>
  </header>
  <main>
${opts.body}
  </main>
  <footer class="site-footer">
    <div class="site-footer-inner">
      <span>Community &amp; operator plugins for Pi Roam · <a href="${r}design/">Design</a></span>
      <span><a href="${REPO_URL}">rcarmo/pi-roam-plugins</a> · MIT License</span>
    </div>
  </footer>
  <script>
    for (const btn of document.querySelectorAll('[data-copy]')) {
      btn.addEventListener('click', async () => {
        const text = btn.getAttribute('data-copy') || '';
        try {
          await navigator.clipboard.writeText(text);
          const prev = btn.textContent;
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = prev; }, 1400);
        } catch {}
      });
    }
  </script>
</body>
</html>
`;
}

function renderPluginPage(entry: CatalogEntry): string {
	const pluginSrcDir = join(ROOT, entry.path);
	const outPluginDir = join(OUT, "plugins", entry.slug);
	mkdirSync(outPluginDir, { recursive: true });

	const srcIconPath = join(pluginSrcDir, "icon.svg");
	if (existsSync(srcIconPath)) {
		cpSync(srcIconPath, join(outPluginDir, "icon.svg"));
	}

	const rawReadme = readFileSync(join(pluginSrcDir, "README.md"), "utf8")
		.replace(/^# .+\r?\n+/, "")
		.replace(/^<picture>[\s\S]*?<\/picture>\r?\n+/, "")
		.replace(/^<p><img[^>]+icon\.svg[^>]*><\/p>\r?\n+/, "");
	const changelogMd = readFileSync(join(pluginSrcDir, "CHANGELOG.md"), "utf8").replace(/^# Changelog\r?\n+/, "");
	const htmlBody = postProcessMarkdownHtml(marked.parse(rawReadme) as string, "../../");
	const changelogHtml = postProcessMarkdownHtml(marked.parse(changelogMd) as string, "../../");

	writeFileSync(
		join(OUT, "assets", "og", `${entry.slug}.svg`),
		ogSvg(entry.title, entry.description, `${entry.pluginName} · v${entry.version}`, entry.slug),
	);

	const installCmd = `pi-roam plugin install ${entry.install.source} --yes && ${entry.install.enable}`;
	const installCmdDisplay = `pi-roam plugin install ${entry.install.source} --yes\n${entry.install.enable}`;
	const metaItem = iconBySlug.get(entry.slug);
	const tierToken = metaItem ? TIER_COLOR_TOKEN[metaItem.tier] : "blue";
	const tierVar = `var(--pmw-${tierToken})`;
	const tierLabel = metaItem?.tierLabel ?? "PLUGIN";

	const body = `    <p class="back-nav col-prose"><a href="../../">← All plugins</a></p>
    <section class="hero col-prose">
      <div class="hero-head">
        ${inlineIcon(entry.slug, 64)}
        <div style="flex:1;min-width:0">
          <div class="topical">${esc(tierLabel)} · ${esc(entry.pluginName)}</div>
          <div class="card-title-row">
            <h1>${esc(entry.title)}</h1>
            <span class="version-pill">v${esc(entry.version)}</span>
            <span class="tier-badge" style="background:color-mix(in srgb, ${tierVar} 14%, transparent);color:${tierVar}">${esc(tierLabel)}</span>
          </div>
          <p>${esc(entry.description)}</p>
          ${ownerLinksRow(entry)}
          <div class="stats-bar">
            <span class="stat-pill">Pi Roam ${esc(entry.compatibleVersions)}</span>
            <span class="stat-pill">Facets: ${esc(entry.facets.join(", "))}</span>
            <span class="stat-pill">Default: ${esc(entry.default)}</span>
          </div>
        </div>
      </div>
      <div class="cmd-row">
        <div class="cmd-box">
          <span>${esc(installCmdDisplay)}</span>
          <button class="copy-btn" type="button" data-copy="${esc(installCmd)}">Copy</button>
        </div>
      </div>
    </section>
    <article class="prose" style="margin-top:2rem">${htmlBody}</article>
    <section class="prose" style="margin-top:2rem">
      <h2>Changelog</h2>
      ${changelogHtml}
    </section>`;

	return renderShell({
		title: `${entry.title} — pi-roam-plugins`,
		description: entry.description,
		ogImage: `assets/og/${entry.slug}.svg`,
		rootRel: "../../",
		activeNav: "catalog",
		body,
	});
}

for (const plugin of catalog.plugins) {
	writeFileSync(join(OUT, "plugins", plugin.slug, "index.html"), renderPluginPage(plugin));
}

// Render Design System page (`docs/design/index.html`)
const designMd = readFileSync(join(ROOT, "DESIGN.md"), "utf8");
const rawDesignHtml = postProcessMarkdownHtml(marked.parse(designMd) as string, "../");
const sheetImgHtml = `<img class="sheet-preview" src="../assets/icons/contact-sheet.svg" alt="Pi Mosaic &amp; Wire icon sheet"/>`;
const designHtml = rawDesignHtml.replace(/(<\/p>)/, `$1\n${sheetImgHtml}`);
writeFileSync(
	join(OUT, "design", "index.html"),
	renderShell({
		title: "Pi Mosaic & Wire — Design System",
		description: "Dual-scheme design rules, typography, and 64×64 SVG icon specification for pi-roam-plugins.",
		ogImage: "assets/og/design.svg",
		rootRel: "../",
		activeNav: "design",
		body: `    <div class="col-prose"><div class="topical">Visual Specification</div></div>
    <article class="prose">${designHtml}</article>`,
	}),
);

// Build Catalog Index (`docs/index.html`)
const plannedItems = ICON_ITEMS.filter((i) => i.slug !== "brand" && !shippedSlugs.has(i.slug));

const shippedCardsHtml = catalog.plugins
	.map((p) => {
		const meta = iconBySlug.get(p.slug);
		const tierLabel = meta?.tierLabel ?? "SEED";
		const tierToken = meta ? TIER_COLOR_TOKEN[meta.tier] : "cyan";
		const tierVar = `var(--pmw-${tierToken})`;
		const ownerLogin = p.owner?.login ?? "";
		const searchBlob = `${p.slug} ${p.title} ${p.pluginName} ${p.description} ${tierLabel} ${ownerLogin} ${p.tags.join(" ")}`.toLowerCase();
		return `      <article class="card" data-status="shipped" data-tier="${esc(tierLabel)}" data-search="${esc(searchBlob)}">
        <div class="card-top">
          <a href="plugins/${esc(p.slug)}/" aria-label="${esc(p.title)}">${inlineIcon(p.slug, 50)}</a>
          <div style="min-width:0">
            <div class="card-title-row">
              <a class="card-title" href="plugins/${esc(p.slug)}/">${esc(p.title)}</a>
              <span class="version-pill">v${esc(p.version)}</span>
              <span class="tier-badge" style="background:color-mix(in srgb, ${tierVar} 14%, transparent);color:${tierVar}">${esc(tierLabel)}</span>
            </div>
            <div class="card-sub">${esc(p.pluginName)}</div>
            ${ownerChipsRow(p)}
          </div>
        </div>
        <p class="card-desc">${esc(p.description)}</p>
        <div class="meta-row">
          ${p.facets.map((f) => `<span class="facet-pill">${esc(f)}</span>`).join("")}
          ${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}
        </div>
      </article>`;
	})
	.join("\n");

const roadmapCardsHtml = plannedItems
	.map((item) => {
		const tierToken = TIER_COLOR_TOKEN[item.tier];
		const tierVar = `var(--pmw-${tierToken})`;
		const issueHref = item.issueNumber !== null ? `${REPO_URL}/issues/${item.issueNumber}` : REPO_URL;
		const searchBlob = `${item.slug} ${item.title} ${item.pluginName ?? ""} ${item.subtitle} ${item.summary} ${item.tierLabel}`.toLowerCase();
		return `      <article class="card roadmap-card" data-status="roadmap" data-tier="${esc(item.tierLabel)}" data-search="${esc(searchBlob)}">
        <div class="card-top">
          ${inlineIcon(item.slug, 48)}
          <div style="min-width:0">
            <div class="card-title-row">
              <a class="card-title" href="${esc(issueHref)}">${esc(item.title)}</a>
              <span class="tier-badge" style="background:color-mix(in srgb, ${tierVar} 14%, transparent);color:${tierVar}">${esc(item.tierLabel)}</span>
              ${item.issueNumber !== null ? `<a class="facet-pill" href="${esc(issueHref)}">#${item.issueNumber}</a>` : ""}
            </div>
            <div class="card-sub">${esc(item.pluginName ?? `rcarmo.${item.slug}`)} · ${esc(item.subtitle)}</div>
          </div>
        </div>
        <p class="card-desc">${esc(item.summary)}</p>
      </article>`;
	})
	.join("\n");

const installRootCmd = `pi-roam plugin install ${catalog.source} --yes`;

const indexBody = `    <section class="hero col-prose">
      <div class="hero-head">
        ${inlineIcon("brand", 64)}
        <div style="min-width:0">
          <div class="topical">
            <span class="mosaic-pips" aria-hidden="true">
              <span style="background:var(--pmw-coral)"></span>
              <span style="background:var(--pmw-yellow)"></span>
              <span style="background:var(--pmw-blue)"></span>
              <span style="background:var(--pmw-cyan)"></span>
            </span>
            <span>Pi Roam Plugin Suite</span>
          </div>
          <h1>pi-roam-plugins</h1>
          <p>Community and operator plugins for <strong>Pi Roam</strong>. Point your server once at this multi-plugin Git repository—every plugin ships with <code>"default": "off"</code> so you can inspect documentation and switch individual capabilities on or off without restarting.</p>
        </div>
      </div>
      <div class="cmd-row">
        <div class="cmd-box">
          <span>${esc(installRootCmd)}</span>
          <button class="copy-btn" type="button" data-copy="${esc(installRootCmd)}">Copy</button>
        </div>
      </div>
      <div class="stats-bar">
        <span class="stat-pill">${catalog.plugins.length} Available</span>
        <span class="stat-pill">${plannedItems.length} Planned</span>
      </div>
    </section>

    <div class="toolbar col-wide">
      <input class="search" id="q" type="search" placeholder="Filter plugins by name, capability, maintainer, or tier…"/>
      <div class="filter-pills" id="filters">
        <button class="filter-pill active" type="button" data-filter="ALL">All (${catalog.plugins.length + plannedItems.length})</button>
        <button class="filter-pill" type="button" data-filter="SHIPPED">Available (${catalog.plugins.length})</button>
        <button class="filter-pill" type="button" data-filter="CORE">Core</button>
        <button class="filter-pill" type="button" data-filter="OBS">Obs</button>
        <button class="filter-pill" type="button" data-filter="STUDIO">Studio</button>
        <button class="filter-pill" type="button" data-filter="INFRA">Infra</button>
        <button class="filter-pill" type="button" data-filter="LABS">Bridge &amp; Lab</button>
      </div>
    </div>

    <section class="col-wide" id="available-section">
      <div class="section-head">
        <h2>Available Plugins</h2>
        <span class="section-note">Ready to install</span>
      </div>
      <div class="grid" id="shipped-grid">
${shippedCardsHtml}
      </div>
    </section>

    <section class="col-wide" id="roadmap">
      <div class="section-head">
        <h2>Planned Roadmap</h2>
        <span class="section-note">Tracked in GitHub Issues</span>
      </div>
      <div class="grid" id="roadmap-grid">
${roadmapCardsHtml}
      </div>
    </section>

    <script>
      const q = document.getElementById('q');
      const cards = [...document.querySelectorAll('.card')];
      const filterBtns = [...document.querySelectorAll('#filters .filter-pill')];
      let activeFilter = 'ALL';

      function applyFilter() {
        const term = q.value.trim().toLowerCase();
        for (const c of cards) {
          const matchesText = !term || (c.dataset.search || '').includes(term);
          const tier = c.dataset.tier || '';
          const status = c.dataset.status || '';
          let matchesPill = true;
          if (activeFilter === 'SHIPPED') matchesPill = status === 'shipped';
          else if (activeFilter === 'LABS') matchesPill = ['BRIDGE', 'DEV', 'LAB'].includes(tier);
          else if (activeFilter !== 'ALL') matchesPill = tier === activeFilter;
          c.style.display = matchesText && matchesPill ? '' : 'none';
        }
      }

      q.addEventListener('input', applyFilter);
      for (const b of filterBtns) {
        b.addEventListener('click', () => {
          activeFilter = b.dataset.filter || 'ALL';
          for (const x of filterBtns) x.classList.toggle('active', x === b);
          applyFilter();
        });
      }
    </script>`;

writeFileSync(
	join(OUT, "index.html"),
	renderShell({
		title: "pi-roam-plugins — Plugin Catalog & Roadmap",
		description: "Community and operator plugins for Pi Roam.",
		ogImage: "assets/og/index.svg",
		rootRel: "",
		activeNav: "catalog",
		body: indexBody,
	}),
);

console.log(
	`Built light/dark system-adaptive catalog site in ./docs (${catalog.plugins.length} available, ${plannedItems.length} roadmap).`,
);
