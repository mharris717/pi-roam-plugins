# Pi Mosaic & Wire — Design System, Typography & Icon Specification

`pi-roam-plugins` uses a unified, **light/dark system-aware** design language across its SVG plugin icons, React UI components, OpenGraph social cards, and static web catalog.

Every asset and page follows **operating-system defaults** (`color-scheme: light dark` with Light as the `:root` baseline and `@media (prefers-color-scheme: dark)` for Dark mode—no JavaScript theme overrides required):
1. **Pi Mosaic & Wire Iconography:** Synthesizes Pi Roam Home’s `1px`-gapped lit pixel-mosaic cells (`AppTile` / `intro-blocks.ts`) with `piclaw-addons`’s `1.8px` precision monoline wireframes—rendering a **light paper tile with dark ink lines** in light mode and a **deep slate tile with light silver lines** in dark mode.
2. **Editorial Continuity & Butterick Typography:** Echoes Earendil’s quiet editorial tone using neutral warm-graphite surfaces, a **system-driven book-serif font stack** for prose and regular-weight headings, **system sans-serif topicals** for labels and navigation, and Matthew Butterick’s *Practical Typography* conventions.

---

## 1. Dual-Scheme Color & Surface Tokens

All icon files and catalog stylesheets draw exclusively from the Light and Dark token sets below. Arbitrary hex values in icon files are rejected by `scripts/check-icons.ts`.

### Icon Tokens (`--pmw-*`)

| Token | Light Mode (`:root`) | Dark Mode (`prefers-color-scheme: dark`) | Role |
|---|---|---|---|
| `--pmw-bg` | `#F7F7F5` | `#16181F` | Squircle instrument tile fill (`x="2" y="2" width="60" height="60" rx="14"`) |
| `--pmw-frame` | `#D4D7DF` | `#2B3240` | Outer `1.5px` squircle stroke & `1.2px` corner registration crosshairs |
| `--pmw-wire` | `#1D2330` | `#B8C4D6` | `1.8px` monoline structural wireframe (**dark lines on light; light lines on dark**) |
| `--pmw-coral` | `#E26B63` | `#F08F88` | Active focal core, Tier 1 (`CORE`) |
| `--pmw-blue` | `#3683AA` | `#4D9ABF` | Primary structural data, Tier 3 (`STUDIO`) |
| `--pmw-yellow` | `#DC9D26` | `#F1BE58` | Time, energy, spark, Tier 2 (`OBS`) |
| `--pmw-cyan` | `#45A3AE` | `#83CCD2` | Secondary flow, starter (`SEED`), network |
| `--pmw-green` | `#469B6E` | `#6AB98E` | Healthy state, storage, Tier 4 (`INFRA`) |
| `--pmw-violet` | `#8471BE` | `#A798D6` | Channels, synthesis, Tier 5 (`BRIDGE` / `LAB`) |
| `--pmw-claw` | `#D64D3B` | `#E05A47` | High-priority alert pips & brand accents |

### Web Catalog Surface Tokens (`build.ts`)

Surfaces use warm-achromatic graphite steps (aligned with `@earendil-works/design-tokens` `graphite-10..900`) rather than blue-saturated SaaS slates:

| Variable | Light Mode (`:root`) | Dark Mode (`prefers-color-scheme: dark`) | Role |
|---|---|---|---|
| `--bg` | `#FCFCFA` | `#161615` | Page canvas (`graphite-10` / `graphite-900`) |
| `--surface` | `#F4F4F0` | `#1D1D1C` | Inset code blocks, wells, and table headers |
| `--card` | `#FFFFFF` | `#20201F` | Plugin cards and framed callouts |
| `--border` | `#E3E3DE` | `#2E2E2C` | Hairline rules and card borders |
| `--border-strong` | `#C7C7C0` | `#464642` | Interactive focus/hover borders |
| `--fg` | `#171716` | `#F2F2EE` | Primary ink |
| `--muted` | `#575752` | `#A8A8A2` | Secondary body text and summaries |
| `--subtle` | `#767670` | `#7E7E78` | Metadata timestamps, versions, and captions |

---

## 2. Typography & Butterick Conventions

The catalog site (`build.ts`) achieves visual continuity with Earendil’s editorial pages using **100% system-installed font stacks** (zero webfont downloads) governed by Butterick’s *Practical Typography* rules:

### Font Stacks

- **Prose & Headings (`--font-serif`):**
  `"Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif`
- **Topicals & UI Chrome (`--font-sans`):**
  `system-ui, -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif`
  *(Used strictly for **topicals**: uppercase section kickers/eyebrows, navigation bar, filter pills, tier tags, `@owner` maintainer chips, form inputs, and table column headers.)*
- **Code & Identifiers (`--font-mono`):**
  `ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace`

### Typographical Rules

1. **Body Point Size & Leading:** Running serif prose is set at `1.125rem` (`18px` desktop, `1.0625rem` mobile) with `1.45` (`145%`) line spacing—tight enough to hold old-style serif lines together, open enough for technical inline code.
2. **Line Length (Measure):** Prose paragraphs, hero introductions, and documentation articles are constrained to **`45–70` characters** (`max-width: 62ch`). Never stretch running text across full multi-column grid widths.
3. **Restrained Heading Weights:** Serif `h1`–`h3` headings use **book weight (`font-weight: 400`)** with tight leading (`1.15`–`1.22`). Hierarchy comes from proportion, topical sans-serif eyebrows, and asymmetric vertical spacing (`margin-top: 2.2em; margin-bottom: 0.45em`), never heavy `700`–`800` bold display text.
4. **Tracked Uppercase Topicals Only:** All-caps sans-serif topicals (`eyebrow`, `tier-badge`, table `th`) carry **`0.065em–0.08em` letterspacing**. Lowercase serif and sans text never receives artificial letterspacing (`letter-spacing: normal`).
5. **OpenType Features & Figures:** Enable `font-kerning: normal` and `font-variant-ligatures: common-ligatures contextual` globally; use `oldstyle-nums proportional-nums` in running prose and `lining-nums tabular-nums` in tables, version badges, and code.
6. **Real Punctuation & Understated Links:** Use true typographic punctuation (`—`, `’`, `“`, `”`, `←`) in generated copy. Style prose links with `1px` `text-underline-offset: 0.18em` rules in muted border/accent tones rather than high-saturation blue underlines.

---

## 3. Dual-Scheme `64×64` SVG Icon Rules

Every icon is generated by `scripts/generate-icons.ts` in **three coordinated forms** (all verified by `bun run check:icons`):

1. **`assets/icons/<slug>.svg` & `plugins/<slug>/icon.svg` (System-Adaptive Standalone SVG):**
   - Contains a single root `<style>` token block setting Light `:root` custom properties (`#F7F7F5` tile + `#1D2330` dark lines) and switching automatically under `@media (prefers-color-scheme: dark)` (`#16181F` tile + `#B8C4D6` light lines).
2. **`assets/icons/light/<slug>.svg` (Static Light Variant):**
   - Pure attribute-only SVG with light background (`#F7F7F5`), `#D4D7DF` registration crosshairs, `#1D2330` dark wireframe lines, and light-balanced mosaic cells. Used in `<picture>` fallbacks (e.g., GitHub.com Markdown, whose image proxy strips internal SVG media queries) and light specimen wells.
3. **`assets/icons/dark/<slug>.svg` (Static Dark Variant):**
   - Pure attribute-only SVG with dark background (`#16181F`), `#2B3240` registration crosshairs, `#B8C4D6` light wireframe lines, and luminous mosaic cells. Used in `<source media="(prefers-color-scheme: dark)">` and dark specimen wells.

### 4-Layer Geometry (`viewBox="0 0 64 64"`)

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <!-- Optional adaptive :root / @media(prefers-color-scheme:dark) <style> in standalone icon.svg -->
  <!-- Layer 1: Squircle instrument tile -->
  <rect x="2" y="2" width="60" height="60" rx="14" fill="var(--pmw-bg, #F7F7F5)" stroke="var(--pmw-frame, #D4D7DF)" stroke-width="1.5"/>
  <!-- Layer 2: Blueprint corner registration crosshairs -->
  <path d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51" stroke="var(--pmw-frame, #D4D7DF)" stroke-width="1.2" stroke-linecap="round"/>
  <!-- Layer 3: Precision 1.8px structural wireframe (dark in light mode, light in dark mode) -->
  <g stroke="var(--pmw-wire, #1D2330)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">
    ...
  </g>
  <!-- Layer 4: Lit 1px-gapped Pi Mosaic cells -->
  <rect x="..." y="..." width="5" height="5" rx="0.8" fill="var(--pmw-coral, #E26B63)"/>
</svg>
```

### Mandatory Constraints

- **Safe Zone:** Keep all wireframe and mosaic geometry inside `11..53` so nothing touches the corner registration crosshairs.
- **1px Mosaic Pitch & Perspective Facets:** Place axis-aligned `rx="0.8"` square cells (`2.8px–6px`) on a `pitch = cellSize + 1` grid with `>= 1.5px` clearance from wireframe strokes. For isometric 3D forms (`restic`), project `2×2` mosaic squares onto each parallelogram face as `<polygon points="…" fill="…"/>` facets preserving uniform `>= 1.4px` inter-tile and wireframe gaps. Limit each icon to **2–4** semantic cell colors.
- **Zero DOM ID Collisions:** Forbidden in all icon SVGs: `<defs>`, `id="..."`, `url(#...)`, `<linearGradient>`, `<radialGradient>`, `<filter>`, `<mask>`, `<clipPath>`, `<script>`, `<image>`, and `<text>`.
- **Byte Budget:** Every `.svg` icon must stay **`<= 2,560` bytes**.

---

## 4. Plugin Integration & Maintainer Attribution

When implementing `plugins/<slug>/`:

1. **Adaptive SVG (`plugins/<slug>/icon.svg`):**
   - Synced from `assets/icons/<slug>.svg` via `bun run sync:icons`, with explicit `width="64" height="64"` and `viewBox="0 0 64 64"`.
   - Embedded directly as inline `<svg>` across the web catalog (`build.ts`) and OpenGraph cards.
   - *(Note on Pi Roam’s **Settings → Plugins** Markdown viewer: `plugins/chrome/plugin-view.tsx` renders `README.md` via `@earendil-works/elanor-markdown` with raw HTML disabled—`'svg'` is in `undrawnElements` and prints as `&lt;svg&gt;` text, `safeSrc()` strips `data:` URLs to plain alt text, and Pi Roam’s baseline `img-src 'self' data: blob:` CSP blocks external `https://` URLs. Keep `plugins/<slug>/README.md` pure text CommonMark without CSP workarounds.)*
2. **Theme-Adaptive React Component (`plugins/<slug>/icon.tsx`):**
   - Generated via `renderPluginIconTsx(slug, "<Pascal>Icon")` with `size = 20` default (matching `@earendil-works/elanor-icons-react`). At small UI sizes (`<= 24px`, such as `20px` sidebar navigation and command menu rows), it omits the outer squircle pill outline and corner registration ticks (`viewBox="8 8 48 48"`, `stroke="var(--pmw-wire, currentColor)"`) to sit natively beside Elanor icons; at larger sizes (`> 24px`), it renders the full 4-layer `64×64` tile.
3. **Host Manifest Token (`plugins/<slug>/plugin.json`):** Because Pi Roam’s **Settings → This Pi → Plugins** list inspects `plugin.json` *without executing plugin code*, it exclusively maps `"icon"` against Pi Roam’s built-in 87-icon Material `PLUGIN_ICONS` table (`shown-plugins.ts`) and falls back to `ShapesIcon` (`"shapes"`) when unset. Always choose a distinct semantic token from the roster below rather than `"shapes"`.
4. **Maintainer Metadata (`plugins/<slug>/package.json`):** Declare `"roam": { "owner": "<github-login>", "contributors": [...], "tags": [...] }`. `sync-catalog.ts` publishes `owner` and `contributors` into `catalog.json`, `build.ts` displays `@login` attribution chips, and `.github/workflows/triage-issues.yml` automatically applies `plugin:<slug>` and notifies `@owner` on matching new issues.

### Roadmap Icon Roster

| Issue | Slug | Plugin ID | Tier | Light / Dark Assets | `plugin.json` `"icon"` |
|---|---|---|---|---|---|
| Repo | `brand` | — | `BRAND` | `assets/icons/{light,dark}/brand.svg` | — |
| Default | `_default` | *(fallback)* | `PKG` | `assets/icons/{light,dark}/_default.svg` | `"archive"` |
| Shipped | `sample` | `rcarmo.sample` | `SEED` | `assets/icons/{light,dark}/sample.svg` | `"plug_connect"` |
| #1 | `scheduler` | `rcarmo.scheduler` | `CORE` | `assets/icons/{light,dark}/scheduler.svg` | `"calendar_month"` |
| #2 | `dream` | `rcarmo.dream` | `CORE` | `assets/icons/{light,dark}/dream.svg` | `"neurology"` |
| #3 | `goals` | `rcarmo.goals` | `CORE` | `assets/icons/{light,dark}/goals.svg` | `"task_alt"` |
| #24 | `plan` | `rcarmo.plan` | `CORE` | `assets/icons/{light,dark}/plan.svg` | `"view_agenda"` |
| #4 | `notify` | `rcarmo.notify` | `CORE` | `assets/icons/{light,dark}/notify.svg` | `"bolt"` |
| #5 | `usage` | `rcarmo.usage` | `OBS` | `assets/icons/{light,dark}/usage.svg` | `"monitoring"` |
| Shipped | `subscriptions` | `rcarmo.subscriptions` | `OBS` | `assets/icons/{light,dark}/subscriptions.svg` | `"dock_to_right"` |
| #6 | `telemetry` | `rcarmo.telemetry` | `OBS` | `assets/icons/{light,dark}/telemetry.svg` | `"steps"` |
| #7 | `editor` | `rcarmo.editor` | `STUDIO` | `assets/icons/{light,dark}/editor.svg` | `"code"` |
| #8 | `office` | `rcarmo.office` | `STUDIO` | `assets/icons/{light,dark}/office.svg` | `"description"` |
| #9 | `drawio` | `rcarmo.drawio` | `STUDIO` | `assets/icons/{light,dark}/drawio.svg` | `"draw"` |
| #10 | `images` | `rcarmo.images` | `STUDIO` | `assets/icons/{light,dark}/images.svg` | `"image"` |
| Shipped | `themes` | `rcarmo.themes` | `STUDIO` | `assets/icons/{light,dark}/themes.svg` | `"visibility"` |
| Shipped | `powertoys` | `rcarmo.powertoys` | `STUDIO` | `assets/icons/{light,dark}/powertoys.svg` | `"build"` |
| #11 | `proxmox` | `rcarmo.proxmox` | `INFRA` | `assets/icons/{light,dark}/proxmox.svg` | `"computer"` |
| #12 | `portainer` | `rcarmo.portainer` | `INFRA` | `assets/icons/{light,dark}/portainer.svg` | `"layers"` |
| #13 | `restic` | `rcarmo.restic` | `INFRA` | `assets/icons/{light,dark}/restic.svg` | `"archive"` |
| #25 | `keepass` | `rcarmo.keepass` | `INFRA` | `assets/icons/{light,dark}/keepass.svg` | `"key"` |
| #14 | `browser` | `rcarmo.browser` | `INFRA` | `assets/icons/{light,dark}/browser.svg` | `"public"` |
| #15 | `telegram` | `rcarmo.telegram` | `BRIDGE` | `assets/icons/{light,dark}/telegram.svg` | `"forum"` |
| #16 | `mail` | `rcarmo.mail` | `BRIDGE` | `assets/icons/{light,dark}/mail.svg` | `"inbox"` |
| #17 | `astgrep` | `rcarmo.astgrep` | `DEV` | `assets/icons/{light,dark}/astgrep.svg` | `"search"` |
| #18 | `autoresearch` | `rcarmo.autoresearch` | `LAB` | `assets/icons/{light,dark}/autoresearch.svg` | `"auto_awesome"` |
