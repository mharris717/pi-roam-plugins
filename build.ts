#!/usr/bin/env bun
/**
 * Generates the static GitHub Pages catalog site into ./docs from catalog.json,
 * README.md, and CHANGELOG.md files (no .tgz archives needed — Pi Roam installs
 * directly from git:github.com/rcarmo/pi-roam-plugins).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { marked } from "marked";
import type { Catalog, CatalogEntry } from "./scripts/sync-catalog.ts";

const ROOT = resolve(import.meta.dir);
const OUT = join(ROOT, "docs");
const SITE_URL = "https://rcarmo.github.io/pi-roam-plugins";

const catalog = JSON.parse(readFileSync(join(ROOT, "catalog.json"), "utf8")) as Catalog;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "plugins"), { recursive: true });
mkdirSync(join(OUT, "assets", "og"), { recursive: true });
writeFileSync(join(OUT, ".nojekyll"), "");
writeFileSync(join(OUT, "catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`);

function esc(text: string): string {
	return String(text ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

function ogSvg(title: string, subtitle: string, meta: string): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e293b"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="640" fill="url(#bg)"/>
  <rect x="64" y="64" width="1152" height="512" rx="24" fill="#111827" stroke="#334155" stroke-width="2"/>
  <text x="112" y="156" fill="#60a5fa" font-family="system-ui, sans-serif" font-size="24" font-weight="600">pi-roam-plugins</text>
  <text x="112" y="252" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="56" font-weight="700">${esc(title)}</text>
  <text x="112" y="332" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="28">${esc(subtitle.slice(0, 78))}</text>
  <text x="112" y="508" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="22">${esc(meta)}</text>
</svg>
`;
}

const CSS = `
:root { color-scheme: light dark; --bg: #0f172a; --panel: #1e293b; --border: #334155; --fg: #f8fafc; --muted: #94a3b8; --accent: #38bdf8; }
@media (prefers-color-scheme: light) { :root { --bg: #f8fafc; --panel: #ffffff; --border: #e2e8f0; --fg: #0f172a; --muted: #475569; --accent: #0284c7; } }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); line-height: 1.6; }
main { max-width: 980px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
pre { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 0.9rem 1rem; overflow-x: auto; }
.hero { margin-bottom: 2rem; }
.search { width: 100%; padding: 0.75rem 1rem; border-radius: 10px; border: 1px solid var(--border); background: var(--panel); color: var(--fg); font-size: 1rem; margin-bottom: 1.5rem; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 1rem; }
.card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 1.25rem; display: flex; flex-direction: column; gap: 0.5rem; }
.meta { font-size: 0.85rem; color: var(--muted); display: flex; gap: 0.5rem; flex-wrap: wrap; }
.tag { background: rgba(56, 189, 248, 0.14); color: var(--accent); padding: 0.12rem 0.5rem; border-radius: 999px; font-size: 0.78rem; }
`;

writeFileSync(join(OUT, "assets", "style.css"), CSS);
writeFileSync(
	join(OUT, "assets", "og", "index.svg"),
	ogSvg("pi-roam-plugins", "Community & operator plugins for Pi Roam", catalog.source),
);

function renderPluginPage(entry: CatalogEntry): string {
	const readmeMd = readFileSync(join(ROOT, entry.path, "README.md"), "utf8");
	const changelogMd = readFileSync(join(ROOT, entry.path, "CHANGELOG.md"), "utf8");
	const htmlBody = marked.parse(readmeMd) as string;
	const changelogHtml = marked.parse(changelogMd) as string;
	writeFileSync(
		join(OUT, "assets", "og", `${entry.slug}.svg`),
		ogSvg(entry.title, entry.description, `${entry.pluginName} · v${entry.version}`),
	);
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${esc(entry.title)} — pi-roam-plugins</title>
  <meta property="og:title" content="${esc(entry.title)}"/>
  <meta property="og:description" content="${esc(entry.description)}"/>
  <meta property="og:image" content="${SITE_URL}/assets/og/${esc(entry.slug)}.svg"/>
  <link rel="stylesheet" href="../../assets/style.css"/>
</head>
<body>
  <main>
    <p><a href="../../">← All plugins</a></p>
    <div class="meta">
      <code>${esc(entry.pluginName)}</code>
      <span>v${esc(entry.version)}</span>
      <span>Pi Roam ${esc(entry.compatibleVersions)}</span>
      <span>Facets: ${esc(entry.facets.join(", "))}</span>
    </div>
    <h3>Install &amp; Enable</h3>
    <pre><code>pi-roam plugin install ${esc(entry.install.source)} --yes
${esc(entry.install.enable)}</code></pre>
    <article>${htmlBody}</article>
    <h2>Changelog</h2>
    <section>${changelogHtml}</section>
  </main>
</body>
</html>
`;
}

for (const plugin of catalog.plugins) {
	const dir = join(OUT, "plugins", plugin.slug);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "index.html"), renderPluginPage(plugin));
}

const cardsHtml = catalog.plugins
	.map(
		(p) => `<article class="card" data-search="${esc(`${p.slug} ${p.title} ${p.pluginName} ${p.description} ${p.tags.join(" ")}`.toLowerCase())}">
  <div><strong><a href="plugins/${esc(p.slug)}/">${esc(p.title)}</a></strong> <small style="color:var(--muted)">v${esc(p.version)}</small></div>
  <div style="font-size:0.92rem">${esc(p.description)}</div>
  <div class="meta"><code>${esc(p.pluginName)}</code> · <span>${esc(p.facets.join(", "))}</span></div>
  <div class="meta">${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>
</article>`,
	)
	.join("\n");

const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>pi-roam-plugins — Plugin Catalog</title>
  <meta property="og:title" content="pi-roam-plugins"/>
  <meta property="og:description" content="Community &amp; operator plugins for Pi Roam"/>
  <meta property="og:image" content="${SITE_URL}/assets/og/index.svg"/>
  <link rel="stylesheet" href="assets/style.css"/>
</head>
<body>
  <main>
    <header class="hero">
      <h1>pi-roam-plugins</h1>
      <p>Point Pi Roam once at this repository to add the full catalog (all plugins ship <code>"default": "off"</code> until toggled on):</p>
      <pre><code>pi-roam plugin install ${esc(catalog.source)} --yes</code></pre>
      <p><a href="https://github.com/rcarmo/pi-roam-plugins">GitHub Repository</a> · <a href="catalog.json">catalog.json</a></p>
    </header>
    <input class="search" id="q" type="search" placeholder="Filter plugins by name, capability, or tag…"/>
    <section class="grid" id="grid">
${cardsHtml}
    </section>
  </main>
  <script>
    const q = document.getElementById('q');
    const cards = [...document.querySelectorAll('#grid .card')];
    q.addEventListener('input', () => {
      const term = q.value.trim().toLowerCase();
      for (const c of cards) c.style.display = !term || c.dataset.search.includes(term) ? '' : 'none';
    });
  </script>
</body>
</html>
`;

writeFileSync(join(OUT, "index.html"), indexHtml);
console.log(`Built static catalog site in ./docs (${catalog.plugins.length} plugin(s)).`);
