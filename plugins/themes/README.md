# Themes

Fifty-six UI, syntax, and terminal colour palettes adapted from PiClaw for Pi Roam, with custom accent tinting for the default appearance.

[![Themes settings dialog](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/themes-dialog.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/themes-dialog.png)

## Features

- **56 palettes across light, dark, and automatic modes:** Includes Dracula, Catppuccin (Latte, Frappe, Macchiato, Mocha), Nord, Gruvbox, Tokyo Night (Night, Storm, Light), Solarized, GitHub, VS Code Modern, Ayu, Rose Pine, Everforest, Monokai Original and Pro, Ristretto, Cobalt2, SynthWave '84 and SynthWave '84 Full, Turbo Pascal, AS/400 Green Screen (5250), Lumon, Noctis, Bearded Arc, and accessibility-focused palettes.
- **Live UI, Shiki, and Ghostty terminal synchronisation:** Maps each palette onto Pi Roam's `--semantic-color-*` custom properties with WCAG 4.5:1 UI text contrast guards while keeping authored syntax colours intact and refreshing open Ghostty terminal palettes immediately.
- **Default accent tinting:** Apply a preset or custom `#RRGGBB` accent colour while keeping Pi Roam's native light and dark neutral surfaces.
- **Zero-flash startup and clean teardown:** Caches the active palette per browser via `PageHeadScripts` so reloads paint in the chosen theme immediately, and restores stock Pi Roam styling cleanly when switched back to `Default` or disabled.
- **Dedicated settings section and command menu:** Browse the searchable swatch gallery under **Your preferences -> Themes** (`?modal=pi.chrome.me/themes`), or run **Choose colour palette...** / **Open theme gallery...** from `Cmd+K` / `Ctrl+K`.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.themes
```
