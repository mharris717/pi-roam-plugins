# <img src="assets/icons/brand.svg" width="36" height="36" align="top" alt="" /> pi-roam-plugins

Community and operator plugins for **Pi Roam** (`@earendil-works/pi-roam`). Browse the interactive web catalog and design spec at **[rcarmo.github.io/pi-roam-plugins](https://rcarmo.github.io/pi-roam-plugins/)**.

Unlike `piclaw-addons`, Pi Roam plugins do **not** require pre-built `.tgz` tarballs: Pi Roam natively loads multi-plugin Git repositories (`chord.plugins` in `package.json`) and compiles TypeScript/React facets on the fly via Chord and `esbuild`.

Every plugin in `plugins/*` sets `"default": "off"` in its `plugin.json`. Adding this repository once populates Pi Roam's built-in **Plugins** page (**Settings → This Pi → Plugins → Yours**) as a live catalog where individual plugins can be read, inspected, and switched **On** or **Off** without restarting the server.

---

## Install into Pi Roam

### Option 1 — Pi Roam Web UI
1. Open **Plugins** (top-bar chip or **Settings → This Pi → Plugins**).
2. Click **Add plugin**, enter:
   ```text
   git:github.com/rcarmo/pi-roam-plugins
   ```
3. Click **Look up**, review the discovered plugins, and click **Install**.
4. Toggle **On** only the plugins you want under **Yours**.

### Option 2 — CLI
```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes

# Enable individual plugins as needed:
pi-roam plugin on rcarmo.sample
```

### Option 3 — Declarative (`pi.json`)
```json
{
  "plugins": {
    "sources": ["git:github.com/rcarmo/pi-roam-plugins"],
    "on": ["rcarmo.sample"]
  }
}
```

---

## Available Plugins

| Icon | Plugin | ID | Version | Facets | Description |
|---|---|---|---|---|---|
| <img src="plugins/sample/icon.svg" width="36" height="36" alt="Sample Counter" /> | [`sample`](plugins/sample/) | `rcarmo.sample` | `0.1.1` | `server`, `web` | Starter reference plugin demonstrating a Pi Roam thing kind, live server state, **Pi Mosaic & Wire** icon (`SampleIcon`), React view, and automated tests. |

---

## Planned Roadmap & Pre-Built Icon Assets

All roadmap icons follow the **[Pi Mosaic & Wire](DESIGN.md)** specification (`1.8px` blueprint monoline instruments + `1px`-gapped Elanor pixel-mosaic cells) and are pre-committed under [`assets/icons/`](assets/icons/) ready for inclusion as each plugin is implemented:

<p><img src="assets/icons/contact-sheet.svg" width="100%" alt="Pi Mosaic & Wire 20-icon asset contact sheet" /></p>

| Icon | Issue | Planned ID | Tier | Summary |
|---|---|---|---|---|
| <img src="assets/icons/scheduler.svg" width="32" height="32" alt="" /> | [#1](https://github.com/rcarmo/pi-roam-plugins/issues/1) | `rcarmo.scheduler` | `CORE` | Cron expressions, interval timers, quiet-hour gates, and durable task dispatches |
| <img src="assets/icons/dream.svg" width="32" height="32" alt="" /> | [#2](https://github.com/rcarmo/pi-roam-plugins/issues/2) | `rcarmo.dream` | `CORE` | Off-hours memory consolidation, transcript distillation, and journal synthesis |
| <img src="assets/icons/goals.svg" width="32" height="32" alt="" /> | [#3](https://github.com/rcarmo/pi-roam-plugins/issues/3) | `rcarmo.goals` | `CORE` | Structured workspace objectives, rubrics, milestones, and autonomous check loops |
| <img src="assets/icons/notify.svg" width="32" height="32" alt="" /> | [#4](https://github.com/rcarmo/pi-roam-plugins/issues/4) | `rcarmo.notify` | `CORE` | Multi-channel operator notifications, Web Push / webhooks, and quiet hours |
| <img src="assets/icons/usage.svg" width="32" height="32" alt="" /> | [#5](https://github.com/rcarmo/pi-roam-plugins/issues/5) | `rcarmo.usage` | `OBS` | Per-provider token accounting, cache-hit efficiency, and budget burn charts |
| <img src="assets/icons/telemetry.svg" width="32" height="32" alt="" /> | [#6](https://github.com/rcarmo/pi-roam-plugins/issues/6) | `rcarmo.telemetry` | `OBS` | Waterfall execution traces for agent turns, tool latency histograms, and OTLP |
| <img src="assets/icons/editor.svg" width="32" height="32" alt="" /> | [#7](https://github.com/rcarmo/pi-roam-plugins/issues/7) | `rcarmo.editor` | `STUDIO` | Embedded CodeMirror 6 workspace file browser and multi-buffer code editor |
| <img src="assets/icons/office.svg" width="32" height="32" alt="" /> | [#8](https://github.com/rcarmo/pi-roam-plugins/issues/8) | `rcarmo.office` | `STUDIO` | Rich viewer & extraction tools for DOCX, XLSX, PPTX, and PDF files |
| <img src="assets/icons/drawio.svg" width="32" height="32" alt="" /> | [#9](https://github.com/rcarmo/pi-roam-plugins/issues/9) | `rcarmo.drawio` | `STUDIO` | Interactive `.drawio` / `.dio.svg` diagram studio with live agent XML editing |
| <img src="assets/icons/images.svg" width="32" height="32" alt="" /> | [#10](https://github.com/rcarmo/pi-roam-plugins/issues/10) | `rcarmo.images` | `STUDIO` | Gallery, comparison loupe, brush mask canvas, and region-targeted inpainting |
| <img src="assets/icons/proxmox.svg" width="32" height="32" alt="" /> | [#11](https://github.com/rcarmo/pi-roam-plugins/issues/11) | `rcarmo.proxmox` | `INFRA` | Proxmox VE cluster status dashboard, QEMU/LXC controls, and snapshots |
| <img src="assets/icons/portainer.svg" width="32" height="32" alt="" /> | [#12](https://github.com/rcarmo/pi-roam-plugins/issues/12) | `rcarmo.portainer` | `INFRA` | Container fleet overview, Compose stack inspection, logs, and redeploys |
| <img src="assets/icons/restic.svg" width="32" height="32" alt="" /> | [#13](https://github.com/rcarmo/pi-roam-plugins/issues/13) | `rcarmo.restic` | `INFRA` | Encrypted Restic repository browser, snapshot diffing, and restore drills |
| <img src="assets/icons/browser.svg" width="32" height="32" alt="" /> | [#14](https://github.com/rcarmo/pi-roam-plugins/issues/14) | `rcarmo.browser` | `INFRA` | Managed Chromium CDP session controller, accessibility snapshots, and preview |
| <img src="assets/icons/telegram.svg" width="32" height="32" alt="" /> | [#15](https://github.com/rcarmo/pi-roam-plugins/issues/15) | `rcarmo.telegram` | `BRIDGE` | Bidirectional Telegram Bot & supergroup forum-topic bridge |
| <img src="assets/icons/mail.svg" width="32" height="32" alt="" /> | [#16](https://github.com/rcarmo/pi-roam-plugins/issues/16) | `rcarmo.mail` | `BRIDGE` | Inbound `.eml` / IMAP triage view and human-approved outbound dispatch |
| <img src="assets/icons/astgrep.svg" width="32" height="32" alt="" /> | [#17](https://github.com/rcarmo/pi-roam-plugins/issues/17) | `rcarmo.astgrep` | `DEV` | Syntax-aware structural code search, linting, and multi-file AST rewrites |
| <img src="assets/icons/autoresearch.svg" width="32" height="32" alt="" /> | [#18](https://github.com/rcarmo/pi-roam-plugins/issues/18) | `rcarmo.autoresearch` | `LAB` | Hypothesis-driven benchmark loops, scorecards, and keep/revert branch gates |

---

## Repository & CI Workflow

1. **`validate-metadata.yml`** — enforces **Pi Mosaic & Wire** icon rules (`scripts/check-icons.ts`), `catalog.json` sync, Pi Roam manifest/dependency/maker rules (`pi-roam plugin check`, TypeScript, Biome), and server + React page stand-in tests.
2. **`sync-catalog.yml`** — verifies `catalog.json` is up to date on `main` pushes; manual `workflow_dispatch` regenerates and commits metadata repairs.
3. **`build.yml`** — builds the static catalog site, OpenGraph social cards, and design spec (`bun run build:site`) and deploys `./docs` to GitHub Pages (`gh-pages`).

See [`DESIGN.md`](DESIGN.md) for the visual system specification and [`AGENTS.md`](AGENTS.md) for contributor conventions.
