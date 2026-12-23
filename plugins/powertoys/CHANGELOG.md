# Changelog

## [0.2.1] - 2026-12-23

- Replaced `SessionHere` (`replaces: true`) when **Hide "Invite people" from the compose box** is enabled so solo sessions return `null`, collapsing `.dockLine` and resetting `--transcript-dock-overlap` to `0px` to maximise timeline content space while preserving collaborator chips in shared sessions.
- Removed the inline plugin icon from inside the PowerToys preference pane body while keeping the frameless `PowertoysIcon` on the left sidebar section tab.
- Preserved the host's initial `document.title` without hardcoded app-name fallbacks, moved screen fallback labels into `messages.ts`, and guarded queued title microtasks on unmount.

## [0.2.0] - 2026-12-23

- Moved PowerToys controls into a dedicated **Your preferences -> PowerToys** section (`?modal=pi.chrome.me/powertoys` and `Cmd+K` / `Ctrl+K` command) and removed rows from the main Preferences and Global Things listings.
- Added **Update browser title with current focus** (`rcarmo.powertoys.focus-title`), synchronising `document.title` with `<session name> - <pane>`, live turn status (`working`, `needs-you`, `failed`), parent project context, and open modal/view headings.
- Added **Hide "Invite people" from the compose box** (`rcarmo.powertoys.hide-invite`), suppressing the solo `[data-coding-here-share]` chip and dock overlap while preserving live collaborator indicators in shared sessions.

## [0.1.0] - 2026-12-23

- Added a PiClaw-style top thumb dragger to Pi Roam compose boxes with mouse/touch vertical resizing, `localStorage` persistence, double-click and keyboard reset, and clean zero-residue teardown (#27).
