# Sample Counter

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../assets/icons/dark/sample.svg" />
  <img src="../../assets/icons/light/sample.svg" width="64" height="64" alt="Sample Counter icon" />
</picture>

Starter reference plugin demonstrating a Pi Roam thing kind, live server state, light/dark-adaptive **Pi Mosaic & Wire** SVG icon (`icon.svg` + `SampleIcon`), React view, and automated tests.

## What it adds

- **Sample Counter** (`rcarmo.sample.counter`): a shared counter thing that Editors can create in any workspace or session, Viewers can read live, and Participants can increment.
- **System-Adaptive Icon** (`icon.svg`, `icon.tsx`): reference implementation of the dual-scheme **Pi Mosaic & Wire** specification—rendering a crisp `#F7F7F5` paper tile with `#1D2330` dark lines in light mode and a `#16181F` tile with `#B8C4D6` lines in dark mode (see [`../../DESIGN.md`](../../DESIGN.md)).

## Enable

```sh
pi-roam plugin on rcarmo.sample
```
