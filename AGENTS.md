# pi-roam-plugins — Agent & Contributor Guide

## Architecture Rules (Enforced by Pi Roam & CI)

1. **Multi-plugin workspace:** Root `package.json` declares `"workspaces": ["plugins/*"]` and `"chord": { "plugins": ["plugins/*"] }`.
2. **Ship raw TypeScript source:** Never commit pre-bundled `dist/` folders inside `plugins/<slug>`. Pi Roam compiles `server.ts`, `worker.ts`, and `web.tsx` on the server via Chord + `esbuild`.
3. **Dormant by default (`"default": "off"`):** Every `plugins/<slug>/plugin.json` must declare `"default": "off"` so installing `git:github.com/rcarmo/pi-roam-plugins` adds the catalog without auto-enabling every plugin at once.
4. **Naming (`rcarmo.<slug>`):**
   - `plugin.json` `name` uses `rcarmo.<slug>` (`pi.*`, `earendil.*`, and `mcp.*` are reserved and refused).
   - Prefer single-word or dot-separated segments; dashes turn into `_` in Code Mode tool names.
   - `plugin.ts` must contain the exact declaration `export const <camel>Plugin = plugin("rcarmo.<slug>");` with no other `plugin(...)` calls and no regex/division `/` tokens.
5. **Manifest & README parity:**
   - `plugin.json` `version` **must equal** `package.json` `version`.
   - `README.md` must begin with `# <title>` matching `plugin.json`'s exact `title` (verified by `pi-roam plugin check`).
   - `CHANGELOG.md` must add a `## [<version>]` section for each release (Pi Roam renders newer entries under *What's new* on the Plugins page).
6. **Host packages ban (`HOST_PACKAGES`):**
   - Never list `@earendil-works/pi-roam`, `react`, `react-dom`, `@base-ui/react`, `@earendil-works/elanor-*`, `@earendil-works/chord`, `@earendil-works/pi-durable`, or `@earendil-works/pi-ai` in `dependencies` or `optionalDependencies`.
   - Declare `"peerDependencies": { "@earendil-works/pi-roam": "^1.10.0" }` in each plugin's `package.json`.
   - Never include `.npmrc` files or symlinks inside `plugins/<slug>` (Pi Roam's staging walker hard-refuses both).
   - `package.json` `exports` may expose only `./contract` (and `./contract.server`, `./contract.worker`, `./contract.web` when needed), never internal `own*.ts` modules.

## Development & Validation Commands

```sh
bun install --ignore-scripts
bun run sync:catalog     # regenerate catalog.json after adding or bumping a plugin
bun run format           # format plugins with Biome
bun run check            # check:catalog + pi-roam plugin check + tsc + biome
bun run test             # catalog/router tests + Node v1/testing server & page suites
bun run build:site       # generate static GitHub Pages catalog into ./docs
```

## Git Workflow

- Use feature branches and pull requests (`gh pr create`) once initial bootstrap is on `main`.
- Always run `bun run sync:catalog`, `bun run check`, and `bun test` locally before pushing.
