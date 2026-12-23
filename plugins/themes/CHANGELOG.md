# Changelog

## [0.1.3] - 2026-12-23

- Cleaned user-facing descriptions, gallery lead text, and preset labels to remove internal project references.

## [0.1.2] - 2026-12-23

- Aligned `.section` inline and top padding with `MeModalRoute`'s `--me-pane-inset` keyline so the `Themes` heading and gallery body share one flush left margin.
- Read live host `--semantic-color-background-canvas` and `--semantic-color-text-primary` tokens when computing Default accent tint variables, and scoped the plugin's `theme-color` meta tag (`data-rcarmo-themes-color`).

## [0.1.1] - 2026-12-23

- Consolidated all theme controls into **Your preferences -> Themes**, updated the small sidebar icon to render frameless, and added a screenshot of the Themes dialog.

## [0.1.0] - 2026-12-23

- Initial release with 56 colour palettes (3 automatic light/dark pairs, 14 light palettes, and 39 dark palettes), Default accent tinting, zero-flash `<head>` hydration, and `Cmd+K` / `Ctrl+K` palette switching.
