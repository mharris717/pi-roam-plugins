# Pi Mosaic & Wire — Design System & Icon Specification

`pi-roam-plugins` uses the **Pi Mosaic & Wire** visual language across its SVG plugin icons, React UI components, OpenGraph social cards, and GitHub Pages showcase.

The system synthesizes two lineages:
1. **Pi Roam Home & Elanor (`@earendil-works/pi-roam`, `@earendil-works/design-tokens`):** Lit `1px`-gapped pixel-mosaic cells (`AppTile` / `intro-blocks.ts` `SYMBOL` and `PIXEL_GLYPHS`) rendered in exact sRGB conversions of Elanor's OKLCH brand primitives.
2. **`piclaw-addons` Technical Monoline (`addons/*/web/icon.ts`):** Crisp `1.8px` rounded-cap architectural wireframes that give every plugin an unmistakable instrument silhouette even at `16px–24px`.

---

## 1. Color & Surface Palette

All icon fills, strokes, and catalog surfaces draw exclusively from this token table. Arbitrary hex colors outside this set are rejected by `scripts/check-icons.ts`.

### Icon Tile & Structural Tokens

| Token | Hex | Role |
|---|---|---|
| `tile-bg` | `#12161F` | Squircle instrument background (`x="2" y="2" width="60" height="60" rx="14"`) |
| `tile-border` | `#263246` | Outer `1.5px` squircle stroke & `1.2px` corner registration crosshairs |
| `wire-stroke` | `#A8B8CE` | `1.8px` monoline structural housing / instrument frame |

### Active Mosaic Cell & Semantic Accent Tokens

| Token | Hex | Source Primitive | Primary Semantic Usage |
|---|---|---|---|
| `coral` | `#F08F88` | `--primitive-color-coral-red` (`logo-symbol-2`) | Active focal core, Tier 1 (`CORE`) |
| `blue` | `#4D9ABF` | `--primitive-color-cerulian-blue` (`logo-symbol-1`) | Primary structural data, Tier 3 (`STUDIO`) |
| `yellow` | `#F1BE58` | `--primitive-color-cream-yellow` (`logo-symbol-3`) | Energy, time, spark, Tier 2 (`OBS`) |
| `cyan` | `#83CCD2` | `--primitive-color-calamine-blue` (`logo-symbol-4`) | Secondary flow, starter (`SEED`), network |
| `green` | `#6AB98E` | `--primitive-color-turquoise-green` | Healthy state, storage, Tier 4 (`INFRA`) |
| `violet` | `#A798D6` | `--primitive-color-amethyst-violet` | Channels, synthesis, Tier 5 (`BRIDGE` / `LAB`) |
| `claw` | `#E05A47` | `piclaw` punch accent | High-priority alert pips & brand accents |

### Web Catalog Surface Tokens (`build.ts`)

| Variable | Dark Mode (Default) | Light Mode (`prefers-color-scheme: light`) |
|---|---|---|
| `--bg` | `#0B0E14` | `#F5F7FA` |
| `--panel` | `#12161F` | `#FFFFFF` |
| `--panel-elevated` | `#181E2B` | `#EEF2F7` |
| `--border` | `#263246` | `#D7DFEB` |
| `--fg` | `#F3F5F8` | `#111622` |
| `--muted` | `#94A3B8` | `#4B586E` |
| `--subtle` | `#64748B` | `#748299` |
| `--accent` | `#4D9ABF` | `#247299` |

---

## 2. SVG Icon Construction Rules (`64×64` Grid)

Every icon in `assets/icons/<slug>.svg` and `plugins/<slug>/icon.svg` **must** obey the following deterministic 4-layer structure (automatically verified by `bun run check:icons`):

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <!-- Layer 1: Squircle instrument tile -->
  <rect x="2" y="2" width="60" height="60" rx="14" fill="#12161F" stroke="#263246" stroke-width="1.5"/>
  <!-- Layer 2: Blueprint corner registration crosshairs -->
  <path d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51" stroke="#263246" stroke-width="1.2" stroke-linecap="round"/>
  <!-- Layer 3: Precision 1.8px structural wireframe -->
  <g stroke="#A8B8CE" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">
    ...
  </g>
  <!-- Layer 4: Lit 1px-gapped Pi Mosaic cells -->
  <rect x="..." y="..." width="5" height="5" rx="0.8" fill="#F08F88"/>
  ...
</svg>
```

### Mandatory Geometry & Purity Constraints

1. **Canvas & Safe Zone:**
   - Root element must be `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">`.
   - All structural wireframes and mosaic cells must sit inside the `10..54` safe zone (`13..51` preferred) so nothing collides with the corner registration crosshairs.
2. **Dual-Layer Hierarchy (Wireframe + Mosaic):**
   - **Wireframe (`#A8B8CE`, `stroke-width="1.8"`):** Draws the recognizable outer instrument silhouette (clock housing, IDE window, document sheet, rack chassis, Erlenmeyer flask, envelope, etc.). Keep geometry crisp: 1–4 primitives, no dense hatching.
   - **Lit Mosaic Core (`rx="0.8"` squares):** Draws the *active signal, payload, or core* of the plugin using `cellSize` squares (`2.8px–6px`, typically `4.5px` or `5px`) placed on a `pitch = cellSize + 1` grid to preserve Pi Roam Home's signature **`1px` crisp inter-cell gap**.
   - Use **2 to 4** palette cell colors per icon so the mosaic reads as structured telemetry rather than confetti.
   - Mosaic cells must never overlap wireframe strokes; leave at least `1.5px` clearance from `#A8B8CE` lines.
3. **Inline-Safe Purity (Zero DOM Collisions):**
   - **Forbidden elements/attributes:** `<defs>`, `id="..."`, `url(#...)`, `<linearGradient>`, `<radialGradient>`, `<filter>`, `<mask>`, `<clipPath>`, `<style>`, `<script>`, `<image>`, and `<text>`.
   - Because every icon is free of `id` references and CSS blocks, any number of icons can be inlined directly into HTML, Markdown, OpenGraph SVGs, or React JSX without ID shadowing.
4. **Byte Budget:**
   - Each standalone `.svg` file must be **`<= 2,048` bytes** (typical icon size is `650 B–1,250 B`).

---

## 3. Asset Pool & Plugin Integration Workflow

All 20 catalog icons (the `brand` mark, `sample`, and roadmap plugins `#1`–`#18`) are pre-authored via `scripts/generate-icons.ts`, indexed in `assets/icons/manifest.json`, and committed under `assets/icons/<slug>.svg`.

When implementing a plugin `plugins/<slug>/`, include its icon in **four places**:

1. **Standalone Plugin SVG (`plugins/<slug>/icon.svg`):**
   - Copy `assets/icons/<slug>.svg` to `plugins/<slug>/icon.svg` (`scripts/check-icons.ts` verifies byte parity between `assets/icons/<slug>.svg` and `plugins/<slug>/icon.svg`).
   - `scripts/sync-catalog.ts` automatically detects `plugins/<slug>/icon.svg`, records `"iconSvg": "plugins/<slug>/icon.svg"` in `catalog.json`, and `build.ts` publishes it to the showcase card, plugin detail header, and OpenGraph social card.
2. **React Icon Component (`plugins/<slug>/icon.tsx`):**
   - Export `<Pascal>Icon` as a pure React SVG component (no external runtime dependencies; imports `type { SVGProps } from "react"` only):
     ```tsx
     import type { SVGProps } from "react";

     export interface SampleIconProps extends SVGProps<SVGSVGElement> {
     	readonly size?: number | string;
     }

     export function SampleIcon({ size = "1em", ...props }: SampleIconProps) {
     	return (
     		<svg
     			xmlns="http://www.w3.org/2000/svg"
     			viewBox="0 0 64 64"
     			width={size}
     			height={size}
     			fill="none"
     			aria-hidden="true"
     			{...props}
     		>
     			{/* Exact layers from icon.svg */}
     		</svg>
     	);
     }
     ```
   - Pass `<Pascal>Icon` as the `icon` property in `web.tsx` (`thingPage(self, Kind, { icon: <Pascal>Icon, ... })`, `appView(self, { icon: <Pascal>Icon, ... })`, tool item cards, and view headers). Defaulting `size = "1em"` lets Pi Roam's navigation rows scale the icon automatically while allowing explicit pixel sizes (`<SampleIcon size={28} />`) in headers.
3. **Host Manifest Fallback (`plugins/<slug>/plugin.json`):**
   - Pi Roam's `plugin.json` `"icon"` field accepts **only** names from Pi Roam's built-in 87-icon Material set (`PLUGIN_ICONS` in `@earendil-works/pi-roam`); arbitrary file paths emit a manifest warning and fail `pi-roam plugin check`.
   - Always set `"icon"` in `plugin.json` to the designated token from the **Roadmap Icon Roster** below.
4. **Plugin Documentation (`plugins/<slug>/README.md`):**
   - Keep `# <Exact Title>` on line 1 (required by `pi-roam plugin check`), followed by the plugin summary and usages.

---

## 4. Roadmap Icon Roster & `plugin.json` Mapping

| Issue | Slug | Plugin ID | Tier | Asset Path | `plugin.json` `"icon"` | Visual Metaphor |
|---|---|---|---|---|---|---|
| Repo | `brand` | — | `BRAND` | `assets/icons/brand.svg` | — | Plugin socket frame + Pi Roam `intro-blocks` 4×4 `SYMBOL` mosaic |
| Shipped | `sample` | `rcarmo.sample` | `SEED` | `assets/icons/sample.svg` | `"shapes"` | Dashed blueprint module frame + 5-cell cross seed |
| #1 | `scheduler` | `rcarmo.scheduler` | `CORE` | `assets/icons/scheduler.svg` | `"calendar_month"` | Precision chronometer ring + upper-right 2×2 cron sweep cells |
| #2 | `dream` | `rcarmo.dream` | `CORE` | `assets/icons/dream.svg` | `"neurology"` | Crescent moon arc + ascending consolidated memory cells |
| #3 | `goals` | `rcarmo.goals` | `CORE` | `assets/icons/goals.svg` | `"task_alt"` | Crosshair reticle ring + locked bullseye mosaic core |
| #4 | `notify` | `rcarmo.notify` | `CORE` | `assets/icons/notify.svg` | `"bolt"` | Monoline bell housing + radiating coral/yellow signal cells |
| #5 | `usage` | `rcarmo.usage` | `OBS` | `assets/icons/usage.svg` | `"monitoring"` | Coordinate axes + dashed trendline + 4-column stacked token mosaic |
| #6 | `telemetry` | `rcarmo.telemetry` | `OBS` | `assets/icons/telemetry.svg` | `"steps"` | Timeline frame + staggered waterfall span cells |
| #7 | `editor` | `rcarmo.editor` | `STUDIO` | `assets/icons/editor.svg` | `"code"` | Window chrome + Pi Roam `PIXEL_GLYPHS.coding` (`</>`) mosaic |
| #8 | `office` | `rcarmo.office` | `STUDIO` | `assets/icons/office.svg` | `"description"` | Folded-corner sheet + 3×3 structured document/table mosaic |
| #9 | `drawio` | `rcarmo.drawio` | `STUDIO` | `assets/icons/drawio.svg` | `"draw"` | Orthogonal connector tree + coral/yellow/blue diagram node pairs |
| #10 | `images` | `rcarmo.images` | `STUDIO` | `assets/icons/images.svg` | `"image"` | Viewport frame + sun ring + pixel-mosaic landscape & inpaint mask |
| #11 | `proxmox` | `rcarmo.proxmox` | `INFRA` | `assets/icons/proxmox.svg` | `"computer"` | Dual hypervisor rack blades + X-fabric cross + VM status cells |
| #12 | `portainer` | `rcarmo.portainer` | `INFRA` | `assets/icons/portainer.svg` | `"layers"` | Vessel hull & gantry crane wire + stacked container mosaic |
| #13 | `restic` | `rcarmo.restic` | `INFRA` | `assets/icons/restic.svg` | `"lock"` | Vault shackle & chassis + 3×2 encrypted snapshot matrix |
| #14 | `browser` | `rcarmo.browser` | `INFRA` | `assets/icons/browser.svg` | `"public"` | Browser chrome + DOMcursor pointer + rendered viewport mosaic |
| #15 | `telegram` | `rcarmo.telegram` | `BRIDGE` | `assets/icons/telegram.svg` | `"forum"` | Paper-plane vector dart + 2×2 forum topic mosaic trail |
| #16 | `mail` | `rcarmo.mail` | `BRIDGE` | `assets/icons/mail.svg` | `"inbox"` | Envelope wireframe + structured message payload mosaic |
| #17 | `astgrep` | `rcarmo.astgrep` | `DEV` | `assets/icons/astgrep.svg` | `"search"` | Magnifying lens & AST branches + root/leaf syntax node cells |
| #18 | `autoresearch` | `rcarmo.autoresearch` | `LAB` | `assets/icons/autoresearch.svg` | `"auto_awesome"` | Erlenmeyer lab flask wireframe + bubbling reagent mosaic |

---

## 5. Catalog & Web Showcase Principles

The static catalog generated by `build.ts` (`https://rcarmo.github.io/pi-roam-plugins/`) extends **Pi Mosaic & Wire** to page layout:

1. **Instrument-Grade Surfaces:** Deep obsidian-navy panels (`#12161F`) with crisp `1px` `#263246` borders and subtle `10px` corner registration ticks on hero banners, paired with clean `#FFFFFF` / `#D7DFEB` cards in light mode.
2. **Icon-First Scannability:** Every shipped plugin card, detail header, roadmap card, and OpenGraph image leads with its bespoke `64×64` **Pi Mosaic & Wire** SVG—never generic placeholder glyphs.
3. **Operational Typography:** Crisp geometric sans-serif headings paired with `ui-monospace` pills for plugin identifiers (`rcarmo.<slug>`), semver badges, facet tags (`server`, `worker`, `web`), tier labels, and one-click copyable CLI commands.
4. **Live Status & Roadmap Transparency:** Both shipped plugins (`catalog.json`) and planned roadmap plugins (`assets/icons/manifest.json`) are browsable and filterable from a single search/tier bar, with roadmap cards linking directly to their tracking GitHub Issues (`#1`–`#18`).
