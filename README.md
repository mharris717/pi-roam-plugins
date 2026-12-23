# <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/brand.svg" /><img src="assets/icons/light/brand.svg" width="36" height="36" align="top" alt="" /></picture> pi-roam-plugins

Community and operator plugins for **Pi Roam** (`@earendil-works/pi-roam`). Browse the web catalog and design specification at **[rcarmo.github.io/pi-roam-plugins](https://rcarmo.github.io/pi-roam-plugins/)**.

This is a replacement for `piclaw-addons`, and will initially focus on bringing to Pi Roam some of the core functionality of [`piclaw`](https://github.com/rcarmo/piclaw) that is "missing" from it.

Every plugin in `plugins/*` sets `"default": "off"` in its `plugin.json`. Adding this repository once populates Pi Roam’s built-in **Plugins** page (**Settings → This Pi → Plugins → Yours**) as a live catalog where individual plugins can be read, inspected, and switched **On** or **Off** without restarting the server.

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

| Icon | Plugin | ID | Version | Maintainer | Facets | Description |
|---|---|---|---|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/sample.svg" /><img src="assets/icons/light/sample.svg" width="36" height="36" alt="Sample counter" /></picture> | [`sample`](plugins/sample/) | `rcarmo.sample` | `0.1.5` | [`@rcarmo`](https://github.com/rcarmo) | `server`, `web` | Starter reference plugin demonstrating a Pi Roam thing kind, live server state, React view, and automated tests. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/subscriptions.svg" /><img src="assets/icons/light/subscriptions.svg" width="36" height="36" alt="Subscriptions" /></picture> | [`subscriptions`](plugins/subscriptions/) | `rcarmo.subscriptions` | `0.1.1` | [`@rcarmo`](https://github.com/rcarmo) | `server`, `web` | Kintsugi and PiClaw subscription and credit meters for Pi Roam with a fixed bottom sidebar pane, permanent footer gauge with rich popover, and session split pane. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/themes.svg" /><img src="assets/icons/light/themes.svg" width="36" height="36" alt="Themes" /></picture> | [`themes`](plugins/themes/) | `rcarmo.themes` | `0.1.2` | [`@rcarmo`](https://github.com/rcarmo) | `server`, `web` | Fifty-six UI, syntax, and terminal colour palettes adapted from PiClaw with custom Default accent tinting. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/powertoys.svg" /><img src="assets/icons/light/powertoys.svg" width="36" height="36" alt="PowerToys" /></picture> | [`powertoys`](plugins/powertoys/) | `rcarmo.powertoys` | `0.2.1` | [`@rcarmo`](https://github.com/rcarmo) | `server`, `web` | Opt-in Pi Roam UX enhancements: resizable compose box, hiding the solo Invite chip, and live contextual browser titles. |

---

## Planned Roadmap

Planned capabilities tracked in [GitHub Issues](https://github.com/rcarmo/pi-roam-plugins/issues):

<p><img src="assets/icons/contact-sheet.svg" width="100%" alt="Pi Mosaic & Wire icon sheet" /></p>

| Icon | Issue | Planned ID | Tier | Summary |
|---|---|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/scheduler.svg" /><img src="assets/icons/light/scheduler.svg" width="32" height="32" alt="" /></picture> | [#1](https://github.com/rcarmo/pi-roam-plugins/issues/1) | `rcarmo.scheduler` | `CORE` | Cron expressions, interval timers, quiet-hour gates, and durable task dispatches |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/dream.svg" /><img src="assets/icons/light/dream.svg" width="32" height="32" alt="" /></picture> | [#2](https://github.com/rcarmo/pi-roam-plugins/issues/2) | `rcarmo.dream` | `CORE` | Off-hours memory consolidation, transcript distillation, and journal synthesis |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/goals.svg" /><img src="assets/icons/light/goals.svg" width="32" height="32" alt="" /></picture> | [#3](https://github.com/rcarmo/pi-roam-plugins/issues/3) | `rcarmo.goals` | `CORE` | Bounded autonomous goal continuation loops with token/time budgets and circuit breakers |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/plan.svg" /><img src="assets/icons/light/plan.svg" width="32" height="32" alt="" /></picture> | [#24](https://github.com/rcarmo/pi-roam-plugins/issues/24) | `rcarmo.plan` | `CORE` | Live 3-state session Plan checklist, side-pane editor, `read/write/edit/patch/update` tool, and prefix-safe context |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/notify.svg" /><img src="assets/icons/light/notify.svg" width="32" height="32" alt="" /></picture> | [#4](https://github.com/rcarmo/pi-roam-plugins/issues/4) | `rcarmo.notify` | `CORE` | Multi-channel operator notifications, Web Push / webhooks, and quiet hours |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/usage.svg" /><img src="assets/icons/light/usage.svg" width="32" height="32" alt="" /></picture> | [#5](https://github.com/rcarmo/pi-roam-plugins/issues/5) | `rcarmo.usage` | `OBS` | Per-provider token accounting, cache-hit efficiency, and budget burn charts |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/telemetry.svg" /><img src="assets/icons/light/telemetry.svg" width="32" height="32" alt="" /></picture> | [#6](https://github.com/rcarmo/pi-roam-plugins/issues/6) | `rcarmo.telemetry` | `OBS` | Waterfall execution traces for agent turns, tool latency histograms, and OTLP |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/editor.svg" /><img src="assets/icons/light/editor.svg" width="32" height="32" alt="" /></picture> | [#7](https://github.com/rcarmo/pi-roam-plugins/issues/7) | `rcarmo.editor` | `STUDIO` | Embedded CodeMirror 6 workspace file browser and multi-buffer code editor |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/office.svg" /><img src="assets/icons/light/office.svg" width="32" height="32" alt="" /></picture> | [#8](https://github.com/rcarmo/pi-roam-plugins/issues/8) | `rcarmo.office` | `STUDIO` | Rich viewer & extraction tools for DOCX, XLSX, PPTX, and PDF files |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/drawio.svg" /><img src="assets/icons/light/drawio.svg" width="32" height="32" alt="" /></picture> | [#9](https://github.com/rcarmo/pi-roam-plugins/issues/9) | `rcarmo.drawio` | `STUDIO` | Interactive `.drawio` / `.dio.svg` diagram studio with live agent XML editing |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/images.svg" /><img src="assets/icons/light/images.svg" width="32" height="32" alt="" /></picture> | [#10](https://github.com/rcarmo/pi-roam-plugins/issues/10) | `rcarmo.images` | `STUDIO` | Gallery, comparison loupe, brush mask canvas, and region-targeted inpainting |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/proxmox.svg" /><img src="assets/icons/light/proxmox.svg" width="32" height="32" alt="" /></picture> | [#11](https://github.com/rcarmo/pi-roam-plugins/issues/11) | `rcarmo.proxmox` | `INFRA` | Proxmox VE cluster status dashboard, QEMU/LXC controls, and snapshots |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/portainer.svg" /><img src="assets/icons/light/portainer.svg" width="32" height="32" alt="" /></picture> | [#12](https://github.com/rcarmo/pi-roam-plugins/issues/12) | `rcarmo.portainer` | `INFRA` | Container fleet overview, Compose stack inspection, logs, and redeploys |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/restic.svg" /><img src="assets/icons/light/restic.svg" width="32" height="32" alt="" /></picture> | [#13](https://github.com/rcarmo/pi-roam-plugins/issues/13) | `rcarmo.restic` | `INFRA` | Encrypted Restic repository browser, snapshot diffing, and restore drills |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/keepass.svg" /><img src="assets/icons/light/keepass.svg" width="32" height="32" alt="" /></picture> | [#25](https://github.com/rcarmo/pi-roam-plugins/issues/25) | `rcarmo.keepass` | `INFRA` | Wrapper for `rcarmo/keepass-mcp` providing `pi.secrets`-unlocked `.kdbx` search, live TOTP, and SSH key inspection |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/browser.svg" /><img src="assets/icons/light/browser.svg" width="32" height="32" alt="" /></picture> | [#14](https://github.com/rcarmo/pi-roam-plugins/issues/14) | `rcarmo.browser` | `INFRA` | Managed Chromium CDP session controller, accessibility snapshots, and preview |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/telegram.svg" /><img src="assets/icons/light/telegram.svg" width="32" height="32" alt="" /></picture> | [#15](https://github.com/rcarmo/pi-roam-plugins/issues/15) | `rcarmo.telegram` | `BRIDGE` | Bidirectional Telegram Bot & supergroup forum-topic bridge |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/mail.svg" /><img src="assets/icons/light/mail.svg" width="32" height="32" alt="" /></picture> | [#16](https://github.com/rcarmo/pi-roam-plugins/issues/16) | `rcarmo.mail` | `BRIDGE` | Inbound `.eml` / IMAP triage view and human-approved outbound dispatch |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/astgrep.svg" /><img src="assets/icons/light/astgrep.svg" width="32" height="32" alt="" /></picture> | [#17](https://github.com/rcarmo/pi-roam-plugins/issues/17) | `rcarmo.astgrep` | `DEV` | Syntax-aware structural code search, linting, and multi-file AST rewrites |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/autoresearch.svg" /><img src="assets/icons/light/autoresearch.svg" width="32" height="32" alt="" /></picture> | [#18](https://github.com/rcarmo/pi-roam-plugins/issues/18) | `rcarmo.autoresearch` | `LAB` | Hypothesis-driven benchmark loops, scorecards, and keep/revert branch gates |

---

## Repository & CI Workflow

1. **`validate-metadata.yml`** — enforces dual-scheme **Pi Mosaic & Wire** icon rules (`scripts/check-icons.ts`), `catalog.json` sync, Pi Roam manifest/dependency/maker rules (`pi-roam plugin check`, TypeScript, Biome), and server + React page stand-in tests.
2. **`triage-issues.yml`** — matches newly opened issues against `catalog.json` and roadmap metadata (`scripts/lib/triage-issue.mjs`), applies `plugin:<slug>` labels automatically, and notifies the declared plugin maintainer (`roam.owner`) without self-pinging.
3. **`sync-catalog.yml`** — verifies `catalog.json` is up to date on `main` pushes; manual `workflow_dispatch` regenerates and commits metadata repairs.
4. **`build.yml`** — builds the system-adaptive catalog site, OpenGraph social cards, and design spec (`bun run build:site`) and deploys `./docs` to GitHub Pages (`gh-pages`).

See [`DESIGN.md`](DESIGN.md) for the visual & typographical specification and [`AGENTS.md`](AGENTS.md) for contributor conventions.
