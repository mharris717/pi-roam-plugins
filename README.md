# <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/brand.svg" /><img src="assets/icons/light/brand.svg" width="36" height="36" align="top" alt="" /></picture> pi-roam-plugins

Community and operator plugins for **Pi Roam** (`@earendil-works/pi-roam`). Every plugin ships with `"default": "off"`, so adding this repository once populates **Settings → This Pi → Plugins → Yours** as an opt-in catalogue where individual capabilities can be switched on or off live without restarting the server.

Browse the full catalogue and planned roadmap at **[rcarmo.github.io/pi-roam-plugins](https://rcarmo.github.io/pi-roam-plugins/)**.

## Install

From the **Plugins** view in Pi Roam (**Add plugin**), enter `git:github.com/rcarmo/pi-roam-plugins`, or install from the CLI:

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.themes rcarmo.powertoys rcarmo.subscriptions
```

For declarative configuration in `pi.json`:

```json
{
  "plugins": {
    "sources": ["git:github.com/rcarmo/pi-roam-plugins"],
    "on": ["rcarmo.themes", "rcarmo.powertoys", "rcarmo.subscriptions"]
  }
}
```

## Available Plugins

| Icon | Plugin | ID | Version | Description |
|---|---|---|---|---|
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/autoresearch.svg" /><img src="assets/icons/light/autoresearch.svg" width="32" height="32" alt="Autoresearch" /></picture> | [`autoresearch`](plugins/autoresearch/) | `rcarmo.autoresearch` | `0.1.0` | Hypothesis-driven benchmark loops that keep improvements, revert regressions, and chart every trial in a lab notebook. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/restic.svg" /><img src="assets/icons/light/restic.svg" width="32" height="32" alt="Restic" /></picture> | [`restic`](plugins/restic/) | `rcarmo.restic` | `0.1.0` | Encrypted Restic backups on a schedule, with snapshot browsing, targeted restores, retention cleanup, and verified restore drills. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/proxmox.svg" /><img src="assets/icons/light/proxmox.svg" width="32" height="32" alt="Proxmox" /></picture> | [`proxmox`](plugins/proxmox/) | `rcarmo.proxmox` | `0.1.0` | Proxmox VE cluster dashboard with metrics, power controls, snapshots and backups, and agent workflows that ask before each change. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/drawio.svg" /><img src="assets/icons/light/drawio.svg" width="32" height="32" alt="Draw.io" /></picture> | [`drawio`](plugins/drawio/) | `rcarmo.drawio` | `0.1.0` | Opens .drawio, .dio and .drawio.svg files in a live diagram editor in the File pane, and gives agents tools to check and outline diagram XML. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/notify.svg" /><img src="assets/icons/light/notify.svg" width="32" height="32" alt="Notify" /></picture> | [`notify`](plugins/notify/) | `rcarmo.notify` | `0.1.0` | Sends Pushover, ntfy, Web Push, and webhook alerts when sessions finish, fail, or need you, with priorities, quiet hours, and an agent `send` tool. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/editor.svg" /><img src="assets/icons/light/editor.svg" width="32" height="32" alt="Editor" /></picture> | [`editor`](plugins/editor/) | `rcarmo.editor` | `0.1.0` | CodeMirror 6 code and Markdown editor for the File pane, with conflict-safe saves on local and remote machines. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/portainer.svg" /><img src="assets/icons/light/portainer.svg" width="32" height="32" alt="Portainer" /></picture> | [`portainer`](plugins/portainer/) | `rcarmo.portainer` | `0.1.0` | Docker fleet overview, live container logs, Compose stack redeploys, and rollback-safe container upgrades through a Portainer server. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/subscriptions.svg" /><img src="assets/icons/light/subscriptions.svg" width="32" height="32" alt="Subscriptions" /></picture> | [`subscriptions`](plugins/subscriptions/) | `rcarmo.subscriptions` | `0.1.2` | Provider subscription window, pacing, and prepaid credit meters with a sidebar dock, footer gauge, and session split pane. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/scheduler.svg" /><img src="assets/icons/light/scheduler.svg" width="32" height="32" alt="Scheduler" /></picture> | [`scheduler`](plugins/scheduler/) | `rcarmo.scheduler` | `0.1.0` | Sends prompts to sessions on cron, interval, or one-time schedules, with quiet hours, model overrides, and a run log. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/telegram.svg" /><img src="assets/icons/light/telegram.svg" width="32" height="32" alt="Telegram" /></picture> | [`telegram`](plugins/telegram/) | `rcarmo.telegram` | `0.1.0` | Bridges a Telegram bot's chats and forum topics to Pi Roam sessions, for the people you allow. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/telemetry.svg" /><img src="assets/icons/light/telemetry.svg" width="32" height="32" alt="Telemetry" /></picture> | [`telemetry`](plugins/telemetry/) | `rcarmo.telemetry` | `0.1.0` | Exports recorded session, subagent, compaction, prompt-cache, and model-tool token metrics to a Graphite Carbon server. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/browser.svg" /><img src="assets/icons/light/browser.svg" width="32" height="32" alt="Browser" /></picture> | [`browser`](plugins/browser/) | `rcarmo.browser` | `0.1.0` | Managed Chromium browsers that people watch and drive beside a session while its agents navigate, inspect, click, and take screenshots, plus VNC remote display panes. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/mail.svg" /><img src="assets/icons/light/mail.svg" width="32" height="32" alt="Mail" /></picture> | [`mail`](plugins/mail/) | `rcarmo.mail` | `0.1.0` | Opens `.eml` files, triages and files mail from IMAP or Microsoft 365, and sends drafts only after a person approves them. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/astgrep.svg" /><img src="assets/icons/light/astgrep.svg" width="32" height="32" alt="AST-Grep" /></picture> | [`astgrep`](plugins/astgrep/) | `rcarmo.astgrep` | `0.1.0` | Syntax-aware code search, rule scans, and previewable multi-file rewrites for agents, powered by ast-grep. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/keepass.svg" /><img src="assets/icons/light/keepass.svg" width="32" height="32" alt="KeePass" /></picture> | [`keepass`](plugins/keepass/) | `rcarmo.keepass` | `0.1.0` | Looks up, creates and rotates credentials, live TOTP codes and SSH keys in a KeePass .kdbx vault through keepass-mcp. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/images.svg" /><img src="assets/icons/light/images.svg" width="32" height="32" alt="Images" /></picture> | [`images`](plugins/images/) | `rcarmo.images` | `0.1.0` | Image gallery, comparison loupe, and brush-mask inpainting, with deterministic WASM image processing tools for agents. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/themes.svg" /><img src="assets/icons/light/themes.svg" width="32" height="32" alt="Themes" /></picture> | [`themes`](plugins/themes/) | `rcarmo.themes` | `0.1.3` | Fifty-six UI, syntax, and terminal colour palettes with custom Default accent tinting. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/usage.svg" /><img src="assets/icons/light/usage.svg" width="32" height="32" alt="Usage" /></picture> | [`usage`](plugins/usage/) | `rcarmo.usage` | `0.1.0` | Token and cost ledger per provider, model, workspace and session, with prompt-cache re-bill diagnostics and a monthly budget for Pi Roam. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/powertoys.svg" /><img src="assets/icons/light/powertoys.svg" width="32" height="32" alt="PowerToys" /></picture> | [`powertoys`](plugins/powertoys/) | `rcarmo.powertoys` | `0.2.2` | Opt-in UX enhancements: resizable compose box, solo Invite-chip hiding, and live contextual browser titles. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/plan.svg" /><img src="assets/icons/light/plan.svg" width="32" height="32" alt="Plan" /></picture> | [`plan`](plugins/plan/) | `rcarmo.plan` | `0.1.0` | A live session checklist with a side-pane editor that people and the agent keep together. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/office.svg" /><img src="assets/icons/light/office.svg" width="32" height="32" alt="Office" /></picture> | [`office`](plugins/office/) | `rcarmo.office` | `0.1.0` | Word, Excel, OpenDocument, PowerPoint, and CSV viewers in the File pane, plus agent tools that read them and PDFs and write new Excel and Word files. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/sample.svg" /><img src="assets/icons/light/sample.svg" width="32" height="32" alt="Sample counter" /></picture> | [`sample`](plugins/sample/) | `rcarmo.sample` | `0.1.5` | Starter reference plugin demonstrating a Pi Roam thing kind, live server state, React view, and automated tests. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/dream.svg" /><img src="assets/icons/light/dream.svg" width="32" height="32" alt="Dream" /></picture> | [`dream`](plugins/dream/) | `rcarmo.dream` | `0.1.0` | Nightly consolidation of recent sessions into Markdown notes, and recall for agents with cited lines and revisions. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/icons/dark/goals.svg" /><img src="assets/icons/light/goals.svg" width="32" height="32" alt="Goals" /></picture> | [`goals`](plugins/goals/) | `rcarmo.goals` | `0.1.0` | Keeps a session's agent working towards a goal, turn after turn, within token, turn and time limits and with a no-progress stop. |

## Development

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check && bun run test
bun run build:site
```

Planned plugins are tracked in [GitHub Issues](https://github.com/rcarmo/pi-roam-plugins/issues). Visual and icon conventions are documented in [`DESIGN.md`](DESIGN.md) and [`AGENTS.md`](AGENTS.md).
