# PowerToys

Opt-in Pi Roam web shell enhancements configured under **Your preferences -> PowerToys**: a vertically resizable compose box, hiding the solo "Invite people" chip, and updating the browser title with the current session and pane focus.

## Features

- **Enable resizable compose box:** Adds a horizontal pill thumb dragger along the top edge of session and start-screen compose boxes (`row-resize`). Drag upward or downward with mouse or touch to adjust composer height (`32px` / `34px` single-line compact mode up to `min(50dvh, 520px)`), synchronised across tabs in `localStorage`. Double-click (or focus and press `ArrowUp`, `ArrowDown`, `Home`, `0`, or `Backspace`) to step or reset to automatic row sizing.
- **Hide "Invite people" from the compose box:** Hides the solo "Invite people to this session" chip (`[data-coding-here-share]`) and collapses its dock spacer above the compose box when working alone, while keeping live collaborator chips visible in shared sessions.
- **Update browser title with current focus:** Updates the browser tab title with `<session name> - <pane>` (plus live turn-status glyphs `⟳` working, `●` needs attention, `!` failed, parent project name when nested below Global, and active modal or view titles), restoring the host title immediately when unchecked.
- **Dedicated preferences section:** Open **Your preferences -> PowerToys** (`?modal=pi.chrome.me/powertoys` or **Open PowerToys settings...** in `Cmd+K` / `Ctrl+K`) to toggle each enhancement independently without reloading the page.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.powertoys
```
