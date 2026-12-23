# Sample counter

[![Sample counter](https://rcarmo.github.io/pi-roam-plugins/assets/icons/sample.svg)](https://rcarmo.github.io/pi-roam-plugins/plugins/sample/)

Starter reference plugin demonstrating a Pi Roam thing kind, live server state, system-adaptive **Pi Mosaic & Wire** icon (`SampleIcon`), React view, and automated tests.

## What it adds

- **Sample counter** (`rcarmo.sample.counter`): a shared counter thing that Editors can create in any workspace or session, Viewers can read live, and Participants can increment.
- **Theme-adaptive kind icon** (`icon.tsx`): registers `SampleIcon` on `thingPage` (matching Elanor’s `20px` default icon sizing and inheriting Pi Roam’s `--semantic-color-*` light and dark tokens), while `plugin.json` sets `"icon": "plug_connect"` for Pi Roam’s host **Plugins** list.

## Enable

```sh
pi-roam plugin on rcarmo.sample
```
