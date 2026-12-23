# Changelog

## [0.1.2] - 2026-12-23

- Aligned `.section` inline and top padding with `MeModalRoute`'s `--me-pane-inset` keyline so the `Themes` heading and gallery body share one flush left margin.
- Read live host `--semantic-color-background-canvas` and `--semantic-color-text-primary` tokens when computing Default accent tint variables, and scoped the plugin's `theme-color` meta tag (`data-rcarmo-themes-color`) so `pi.chrome`'s own meta tags are left untouched.

## [0.1.1] - 2026-12-23

- Consolidated all theme controls into the dedicated **Your preferences -> Themes** section (removing duplicate rows from the main Preferences list), updated the small sidebar icon to render frameless, and added a screenshot of the Themes dialog to `README.md`.

## [0.1.0] - 2026-12-23

- Ported all 56 PiClaw colour palettes (3 automatic light/dark pairs, 14 light palettes, and 39 dark palettes including SynthWave '84, SynthWave '84 Full, and AS/400 monochrome phosphor) with Default accent tinting, zero-flash `<head>` hydration, and `Cmd+K` / `Ctrl+K` palette switching.
