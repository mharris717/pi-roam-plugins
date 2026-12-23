# Changelog

## [0.2.0] - 2026-12-23

- Moved PowerToys controls into a dedicated **Your preferences -> PowerToys** section (`?modal=pi.chrome.me/powertoys` and `Cmd+K` / `Ctrl+K` command) and removed rows from the main Preferences and Global Things listings.
- Added **Update browser title with current focus** (`rcarmo.powertoys.focus-title`), synchronising `document.title` with `<session name> - <pane>`, live turn status (`working`, `needs-you`, `failed`), parent project context, and open modal/view headings.
- Added **Hide "Invite people" from the compose box** (`rcarmo.powertoys.hide-invite`), suppressing the solo `[data-coding-here-share]` chip and dock overlap while preserving live collaborator indicators in shared sessions.

## [0.1.0] - 2026-12-23

- Added a PiClaw-style top thumb dragger to Pi Roam compose boxes with mouse/touch vertical resizing, `localStorage` persistence, double-click and keyboard reset, and clean zero-residue teardown (#27).
