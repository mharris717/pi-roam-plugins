## [0.1.5]

### Changed

- Restored pure text-only CommonMark `README.md` without external CSP-patching plugins (`@earendil-works/elanor-markdown` escapes raw `<svg>` tags and strips `data:` image URLs inside Pi Roam’s **Plugins** settings dialog; the SVG remains embedded inline in `icon.tsx` and on the web catalog).

## [0.1.4]

### Added

- Added pure-CommonMark linked **Pi Mosaic & Wire** SVG icon badge to `README.md`.

## [0.1.3]

### Fixed

- Removed raw `<picture>`/`<img>` HTML from `README.md` (Pi Roam’s Plugins page renders pure CommonMark without raw HTML pass-through).
- Changed `plugin.json` `"icon"` from Pi Roam’s generic `"shapes"` fallback to `"plug_connect"`, adopted sentence-case title (`"Sample counter"`), and aligned `SampleIcon` default `size = 20` with Elanor’s icon contract.

## [0.1.2]

### Added

- Declared `roam.owner` maintainer metadata (`rcarmo`) for automated issue triage and catalog attribution.

### Changed

- Upgraded `icon.svg` and `SampleIcon` (`icon.tsx`) to full light/dark system-default adaptivity (light `#F7F7F5` tile with `#1D2330` dark lines in light mode; `#16181F` tile with `#B8C4D6` lines in dark mode).

## [0.1.1]

### Added

- Adopted the **Pi Mosaic & Wire** plugin icon (`icon.svg` and `SampleIcon` React component in `icon.tsx`) wired into `thingPage` and `CounterScreen`.

## [0.1.0]

### Added

- Initial reference counter kind (`rcarmo.sample.counter`), server value store, React view, and server/page tests.
