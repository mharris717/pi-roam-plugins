#!/usr/bin/env bun
/**
 * Generates the static GitHub Pages catalog site into ./docs using the
 * "Pi Mosaic & Wire" design system (see DESIGN.md).
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { marked } from "marked";
import {
	ICON_ITEMS,
	MOSAIC_PALETTE,
	renderMosaicIconInner,
	TIER_HEX,
	TILE_BG,
	TILE_STROKE,
} from "./scripts/generate-icons.ts";
import type { Catalog, CatalogEntry } from "./scripts/sync-catalog.ts";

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
mkdirSync(join(OUT, "assets", "icons"), { recursive: true });
mkdirSync(join(OUT, "assets", "og"), { recursive: true });
writeFileSync(join(OUT, ".nojekyll"), "");
writeFileSync(join(OUT, "catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`);

// Copy all canonical SVG icon assets + manifest + contact sheet into docs/assets/icons/
const srcIconsDir = join(ROOT, "assets", "icons");
for (const entry of readdirSync(srcIconsDir)) {
	copyFileSync(join(srcIconsDir, entry), join(OUT, "assets", "icons", entry));
}

function esc(text: string): string {
	return String(text ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

function inlineIcon(slug: string, size: number, cls = "icon-svg"): string {
	const targetSlug = ICON_ITEMS.some((i) => i.slug === slug) ? slug : "sample";
	return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" fill="none" aria-hidden="true">\n${renderMosaicIconInner(targetSlug)}\n</svg>`;
}

function ogSvg(title: string, subtitle: string, meta: string, iconSlug = "brand"): string {
	const safeIcon = ICON_ITEMS.some((i) => i.slug === iconSlug) ? iconSlug : "brand";
	const iconInner = renderMosaicIconInner(safeIcon);
	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640" fill="none">
  <rect width="1280" height="640" fill="#0B0E14"/>
  <rect x="48" y="48" width="1184" height="544" rx="28" fill="${TILE_BG}" stroke="${TILE_STROKE}" stroke-width="2"/>
  <path d="M84 108V84H108M1196 108V84H1172M84 532V556H108M1196 532V556H1172" stroke="${TILE_STROKE}" stroke-width="2.5" stroke-linecap="round"/>
  <rect x="104" y="126" width="14" height="14" rx="2" fill="${MOSAIC_PALETTE.coral}"/>
  <rect x="121" y="126" width="14" height="14" rx="2" fill="${MOSAIC_PALETTE.yellow}"/>
  <rect x="138" y="126" width="14" height="14" rx="2" fill="${MOSAIC_PALETTE.blue}"/>
  <rect x="155" y="126" width="14" height="14" rx="2" fill="${MOSAIC_PALETTE.cyan}"/>
  <text x="184" y="139" fill="#94A3B8" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="20" font-weight="700">rcarmo/pi-roam-plugins</text>
  <text x="104" y="256" fill="#F8FAFC" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="60" font-weight="800">${esc(title)}</text>
  <text x="104" y="324" fill="#94A3B8" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="27">${esc(subtitle.slice(0, 68))}</text>
  <rect x="104" y="468" width="680" height="54" rx="12" fill="#0B0E14" stroke="${TILE_STROKE}" stroke-width="1.5"/>
  <text x="128" y="502" fill="${MOSAIC_PALETTE.cyan}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="21" font-weight="600">${esc(meta)}</text>
  <svg x="936" y="200" width="224" height="224" viewBox="0 0 64 64" fill="none">
${iconInner}
  </svg>
</svg>
`;
}

const CSS = `:root {
  color-scheme: dark light;
  --bg: #0b0e14;
  --panel: #12161f;
  --panel-elevated: #181e2b;
  --code-bg: #0d1018;
  --border: #263246;
  --border-hover: #4d9abf;
  --fg: #f3f5f8;
  --muted: #94a3b8;
  --subtle: #64748b;
  --accent: #4d9abf;
  --coral: #f08f88;
  --yellow: #f1be58;
  --cyan: #83ccd2;
  --green: #6ab98e;
  --violet: #a798d6;
  --claw: #e05a47;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #f5f7fa;
    --panel: #ffffff;
    --panel-elevated: #eef2f7;
    --code-bg: #f0f3f8;
    --border: #d7dfeb;
    --border-hover: #247299;
    --fg: #111622;
    --muted: #4b586e;
    --subtle: #748299;
    --accent: #247299;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  background: var(--bg);
  color: var(--fg);
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
pre, code {
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
code {
  font-size: 0.88em;
  background: var(--panel-elevated);
  padding: 0.14rem 0.4rem;
  border-radius: 5px;
}
pre code { background: transparent; padding: 0; font-size: 0.88rem; }
pre {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 0.9rem 1.05rem;
  overflow-x: auto;
  margin: 0.75rem 0;
}
.topbar {
  border-bottom: 1px solid var(--border);
  background: var(--panel);
}
.topbar-inner {
  max-width: 1080px;
  margin: 0 auto;
  padding: 0.85rem 1.25rem;
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  align-items: center;
  justify-content: space-between;
}
.brand-link {
  display: inline-flex;
  align-items: center;
  gap: 0.7rem;
  color: var(--fg);
  font-weight: 750;
  font-size: 1.02rem;
  letter-spacing: -0.01em;
}
.brand-link:hover { text-decoration: none; }
.nav-links {
  display: flex;
  flex-wrap: wrap;
  gap: 1.15rem;
  font-size: 0.9rem;
  font-weight: 550;
}
.nav-links a { color: var(--muted); }
.nav-links a:hover, .nav-links a.active { color: var(--fg); text-decoration: none; }
main {
  max-width: 1080px;
  margin: 0 auto;
  padding: 2rem 1.25rem 4.5rem;
}
.blueprint-frame {
  position: relative;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 1.85rem;
}
.blueprint-frame::before,
.blueprint-frame::after {
  content: "";
  position: absolute;
  width: 12px;
  height: 12px;
  border-color: var(--border);
  border-style: solid;
  pointer-events: none;
}
.blueprint-frame::before {
  top: 10px;
  left: 10px;
  border-width: 1.5px 0 0 1.5px;
}
.blueprint-frame::after {
  bottom: 10px;
  right: 10px;
  border-width: 0 1.5px 1.5px 0;
}
.hero-head {
  display: flex;
  gap: 1.25rem;
  align-items: flex-start;
}
.mosaic-pips {
  display: inline-flex;
  gap: 2px;
  margin-bottom: 0.45rem;
}
.mosaic-pips span {
  width: 8px;
  height: 8px;
  border-radius: 1.5px;
  display: inline-block;
}
.hero h1 {
  margin: 0;
  font-size: clamp(1.65rem, 3vw, 2.15rem);
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.2;
}
.hero p {
  margin: 0.55rem 0 0;
  color: var(--muted);
  max-width: 68ch;
  font-size: 0.98rem;
}
.cmd-row {
  margin-top: 1.2rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  align-items: center;
}
.cmd-box {
  flex: 1;
  min-width: 260px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 0.65rem 0.9rem;
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.86rem;
}
.copy-btn {
  border: 1px solid var(--border);
  background: var(--panel-elevated);
  color: var(--fg);
  font-family: inherit;
  font-size: 0.76rem;
  font-weight: 650;
  padding: 0.32rem 0.68rem;
  border-radius: 6px;
  cursor: pointer;
  flex-shrink: 0;
}
.copy-btn:hover { border-color: var(--border-hover); }
.stats-bar {
  margin-top: 1.1rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.78rem;
  color: var(--muted);
}
.stat-pill {
  background: var(--panel-elevated);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 0.2rem 0.7rem;
}
.toolbar {
  margin: 1.75rem 0 1.5rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: center;
  justify-content: space-between;
}
.search {
  flex: 1;
  min-width: 240px;
  padding: 0.68rem 0.95rem;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--fg);
  font-size: 0.94rem;
  font-family: inherit;
}
.search:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.filter-pill {
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--muted);
  font-size: 0.76rem;
  font-weight: 700;
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 0.38rem 0.68rem;
  border-radius: 8px;
  cursor: pointer;
}
.filter-pill.active, .filter-pill:hover {
  color: var(--fg);
  border-color: var(--border-hover);
  background: var(--panel-elevated);
}
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  margin: 2rem 0 0.9rem;
}
.section-head h2 {
  margin: 0;
  font-size: 1.18rem;
  font-weight: 750;
  letter-spacing: -0.01em;
}
.section-head span {
  font-size: 0.82rem;
  color: var(--muted);
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
  gap: 0.95rem;
}
.card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 1.15rem;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  transition: border-color 0.14s ease, transform 0.14s ease;
}
.card:hover {
  border-color: var(--border-hover);
  transform: translateY(-1px);
}
.card.roadmap-card {
  border-style: dashed;
}
.card-top {
  display: flex;
  gap: 0.85rem;
  align-items: flex-start;
}
.icon-svg {
  flex-shrink: 0;
  display: block;
}
.card-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
}
.card-title {
  font-size: 1.02rem;
  font-weight: 750;
  color: var(--fg);
}
.version-pill, .tier-badge, .facet-pill, .tag {
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.72rem;
  font-weight: 700;
  padding: 0.1rem 0.46rem;
  border-radius: 5px;
}
.version-pill {
  background: rgba(106, 185, 142, 0.15);
  color: var(--green);
}
.facet-pill {
  background: var(--panel-elevated);
  border: 1px solid var(--border);
  color: var(--muted);
}
.tag {
  background: rgba(77, 154, 191, 0.14);
  color: var(--accent);
}
.card-sub {
  font-size: 0.78rem;
  color: var(--subtle);
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  margin-top: 0.15rem;
}
.card-desc {
  font-size: 0.9rem;
  color: var(--muted);
  margin: 0;
}
.meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.38rem;
  align-items: center;
  margin-top: auto;
}
.prose h1, .prose h2, .prose h3 { letter-spacing: -0.01em; }
.prose table {
  width: 100%;
  border-collapse: collapse;
  margin: 1rem 0;
  font-size: 0.88rem;
}
.prose th, .prose td {
  border: 1px solid var(--border);
  padding: 0.5rem 0.65rem;
  text-align: left;
}
.prose th { background: var(--panel-elevated); }
.sheet-preview {
  width: 100%;
  height: auto;
  border-radius: 14px;
  border: 1px solid var(--border);
  margin: 1rem 0 1.75rem;
  display: block;
}
footer {
  max-width: 1080px;
  margin: 0 auto;
  padding: 1.5rem 1.25rem 3rem;
  border-top: 1px solid var(--border);
  color: var(--subtle);
  font-size: 0.84rem;
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  justify-content: space-between;
}
@media (max-width: 640px) {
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
	ogSvg("Pi Mosaic & Wire", "Design System & 64x64 SVG Icon Specification", "DESIGN.md · 20 Vector Assets", "brand"),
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
  <nav class="topbar">
    <div class="topbar-inner">
      <a class="brand-link" href="${r}">
        ${inlineIcon("brand", 34)}
        <span>pi-roam-plugins</span>
      </a>
      <div class="nav-links">
        <a href="${r}" class="${opts.activeNav === "catalog" ? "active" : ""}">Catalog</a>
        <a href="${r}#roadmap">Roadmap</a>
        <a href="${r}design/" class="${opts.activeNav === "design" ? "active" : ""}">Design System</a>
        <a href="${r}catalog.json">catalog.json</a>
        <a href="${REPO_URL}">GitHub</a>
      </div>
    </div>
  </nav>
  <main>
${opts.body}
  </main>
  <footer>
    <span>Built with the <a href="${r}design/">Pi Mosaic &amp; Wire</a> design system for Pi Roam.</span>
    <span><a href="${REPO_URL}">rcarmo/pi-roam-plugins</a> · MIT License</span>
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
		copyFileSync(srcIconPath, join(outPluginDir, "icon.svg"));
	}

	const rawReadme = readFileSync(join(pluginSrcDir, "README.md"), "utf8")
		.replace(/^# .+\r?\n+/, "")
		.replace(/^<p><img[^>]+icon\.svg[^>]*><\/p>\r?\n+/, "");
	const changelogMd = readFileSync(join(pluginSrcDir, "CHANGELOG.md"), "utf8");
	const htmlBody = marked.parse(rawReadme) as string;
	const changelogHtml = marked.parse(changelogMd) as string;

	writeFileSync(
		join(OUT, "assets", "og", `${entry.slug}.svg`),
		ogSvg(entry.title, entry.description, `${entry.pluginName} · v${entry.version}`, entry.slug),
	);

	const installCmd = `pi-roam plugin install ${entry.install.source} --yes && ${entry.install.enable}`;
	const metaItem = iconBySlug.get(entry.slug);
	const tierHex = metaItem ? TIER_HEX[metaItem.tier] : MOSAIC_PALETTE.blue;
	const tierLabel = metaItem?.tierLabel ?? "PLUGIN";

	const body = `    <p style="margin:0 0 1rem;font-size:0.88rem"><a href="../../">← Back to catalog</a></p>
    <section class="blueprint-frame hero">
      <div class="hero-head">
        ${inlineIcon(entry.slug, 68)}
        <div style="flex:1">
          <div class="card-title-row">
            <h1>${esc(entry.title)}</h1>
            <span class="version-pill">v${esc(entry.version)}</span>
            <span class="tier-badge" style="background:${tierHex}24;color:${tierHex}">${esc(tierLabel)}</span>
          </div>
          <p>${esc(entry.description)}</p>
          <div class="stats-bar">
            <span class="stat-pill">${esc(entry.pluginName)}</span>
            <span class="stat-pill">Pi Roam ${esc(entry.compatibleVersions)}</span>
            <span class="stat-pill">Facets: ${esc(entry.facets.join(", "))}</span>
            <span class="stat-pill">Default: ${esc(entry.default)}</span>
          </div>
        </div>
      </div>
      <div class="cmd-row">
        <div class="cmd-box">
          <span>${esc(installCmd)}</span>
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
const designHtml = marked.parse(designMd) as string;
writeFileSync(
	join(OUT, "design", "index.html"),
	renderShell({
		title: "Pi Mosaic & Wire — Design System",
		description: "Design rules, color tokens, and 64x64 SVG icon specification for pi-roam-plugins.",
		ogImage: "assets/og/design.svg",
		rootRel: "../",
		activeNav: "design",
		body: `    <img class="sheet-preview" src="../assets/icons/contact-sheet.svg" alt="Pi Mosaic & Wire 20-icon asset contact sheet"/>
    <article class="prose">${designHtml}</article>`,
	}),
);

// Build Catalog Index (`docs/index.html`)
const plannedItems = ICON_ITEMS.filter((i) => i.slug !== "brand" && !shippedSlugs.has(i.slug));

const shippedCardsHtml = catalog.plugins
	.map((p) => {
		const meta = iconBySlug.get(p.slug);
		const tierLabel = meta?.tierLabel ?? "SEED";
		const tierHex = meta ? TIER_HEX[meta.tier] : MOSAIC_PALETTE.cyan;
		const searchBlob = `${p.slug} ${p.title} ${p.pluginName} ${p.description} ${tierLabel} ${p.tags.join(" ")}`.toLowerCase();
		return `      <article class="card" data-status="shipped" data-tier="${esc(tierLabel)}" data-search="${esc(searchBlob)}">
        <div class="card-top">
          <a href="plugins/${esc(p.slug)}/" aria-label="${esc(p.title)}">${inlineIcon(p.slug, 50)}</a>
          <div>
            <div class="card-title-row">
              <a class="card-title" href="plugins/${esc(p.slug)}/">${esc(p.title)}</a>
              <span class="version-pill">v${esc(p.version)}</span>
              <span class="tier-badge" style="background:${tierHex}24;color:${tierHex}">${esc(tierLabel)}</span>
            </div>
            <div class="card-sub">${esc(p.pluginName)}</div>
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
		const tierHex = TIER_HEX[item.tier];
		const issueHref = item.issueNumber !== null ? `${REPO_URL}/issues/${item.issueNumber}` : REPO_URL;
		const searchBlob = `${item.slug} ${item.title} ${item.pluginName ?? ""} ${item.subtitle} ${item.summary} ${item.tierLabel}`.toLowerCase();
		return `      <article class="card roadmap-card" data-status="roadmap" data-tier="${esc(item.tierLabel)}" data-search="${esc(searchBlob)}">
        <div class="card-top">
          ${inlineIcon(item.slug, 48)}
          <div>
            <div class="card-title-row">
              <a class="card-title" href="${esc(issueHref)}">${esc(item.title)}</a>
              <span class="tier-badge" style="background:${tierHex}24;color:${tierHex}">${esc(item.tierLabel)}</span>
              ${item.issueNumber !== null ? `<a class="facet-pill" href="${esc(issueHref)}">#${item.issueNumber}</a>` : ""}
            </div>
            <div class="card-sub">${esc(item.pluginName ?? `rcarmo.${item.slug}`)} · ${esc(item.subtitle)}</div>
          </div>
        </div>
        <p class="card-desc">${esc(item.summary)}</p>
        <div class="meta-row">
          <span class="facet-pill">icon ready</span>
          <span class="facet-pill">manifest: ${esc(item.roamManifestIcon ?? "shapes")}</span>
        </div>
      </article>`;
	})
	.join("\n");

const installRootCmd = `pi-roam plugin install ${catalog.source} --yes`;

const indexBody = `    <header class="blueprint-frame hero">
      <div class="hero-head">
        ${inlineIcon("brand", 68)}
        <div>
          <div class="mosaic-pips" aria-hidden="true">
            <span style="background:${MOSAIC_PALETTE.coral}"></span>
            <span style="background:${MOSAIC_PALETTE.yellow}"></span>
            <span style="background:${MOSAIC_PALETTE.blue}"></span>
            <span style="background:${MOSAIC_PALETTE.cyan}"></span>
          </div>
          <h1>pi-roam-plugins</h1>
          <p>Community and operator plugins for <strong>Pi Roam</strong>. Add this multi-plugin Git repository once—every plugin ships with <code>"default": "off"</code> so you can inspect and toggle individual capabilities live from Pi Roam's native Plugins page.</p>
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
        <span class="stat-pill">${plannedItems.length} Planned on Roadmap</span>
        <span class="stat-pill">Pi Mosaic &amp; Wire SVG System</span>
        <span class="stat-pill">Zero .tgz Build Step</span>
      </div>
    </header>

    <div class="toolbar">
      <input class="search" id="q" type="search" placeholder="Search available &amp; roadmap plugins by name, capability, or tier…"/>
      <div class="filter-pills" id="filters">
        <button class="filter-pill active" type="button" data-filter="ALL">All (${catalog.plugins.length + plannedItems.length})</button>
        <button class="filter-pill" type="button" data-filter="SHIPPED">Available (${catalog.plugins.length})</button>
        <button class="filter-pill" type="button" data-filter="CORE">CORE</button>
        <button class="filter-pill" type="button" data-filter="OBS">OBS</button>
        <button class="filter-pill" type="button" data-filter="STUDIO">STUDIO</button>
        <button class="filter-pill" type="button" data-filter="INFRA">INFRA</button>
        <button class="filter-pill" type="button" data-filter="LABS">BRIDGE · LAB</button>
      </div>
    </div>

    <section id="available-section">
      <div class="section-head">
        <h2>Available Plugins</h2>
        <span>Shipped in plugins/*</span>
      </div>
      <div class="grid" id="shipped-grid">
${shippedCardsHtml}
      </div>
    </section>

    <section id="roadmap">
      <div class="section-head">
        <h2>Planned Roadmap</h2>
        <span>Icons committed in assets/icons/* · Tracked in GitHub Issues #1–#18</span>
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
		description: "Community and operator plugins for Pi Roam, styled with the Pi Mosaic & Wire design system.",
		ogImage: "assets/og/index.svg",
		rootRel: "",
		activeNav: "catalog",
		body: indexBody,
	}),
);

console.log(
	`Built Pi Mosaic & Wire catalog site in ./docs (${catalog.plugins.length} available, ${plannedItems.length} roadmap, ${ICON_ITEMS.length} SVG icons).`,
);
