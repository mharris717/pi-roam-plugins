# pi-roam-plugins

Community and operator plugins for **Pi Roam** (`@earendil-works/pi-roam`). Browse the web catalog at **[rcarmo.github.io/pi-roam-plugins](https://rcarmo.github.io/pi-roam-plugins/)**.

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

| Plugin | ID | Version | Facets | Description |
|---|---|---|---|---|
| [`sample`](plugins/sample/) | `rcarmo.sample` | `0.1.0` | `server`, `web` | Starter reference plugin demonstrating a Pi Roam thing kind, live server state, React view, and automated tests. |

---

## Repository & CI Workflow

1. **`validate-metadata.yml`** — validates `catalog.json` sync, enforces Pi Roam manifest/dependency/maker rules (`pi-roam plugin check`, TypeScript, Biome), and runs server + React page stand-in tests on PRs and `main`.
2. **`sync-catalog.yml`** — verifies `catalog.json` is up to date on `main` pushes; manual `workflow_dispatch` regenerates and commits metadata repairs.
3. **`build.yml`** — builds the static catalog site and `catalog.json` (`bun run build:site`) and deploys `./docs` to GitHub Pages (`gh-pages`).

See [`AGENTS.md`](AGENTS.md) for contributor and agent conventions.
