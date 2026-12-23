# Sample counter

Starter reference plugin demonstrating a Pi Roam thing kind, live server state, system-adaptive **Pi Mosaic & Wire** icon (`SampleIcon`), React view, and automated tests.

## What it adds

- **Sample counter** (`rcarmo.sample.counter`): a shared counter thing that Editors can create in any workspace or session, Viewers can read live, and Participants can increment.
- **Theme-adaptive kind icon** (`icon.tsx`): embeds the **Pi Mosaic & Wire** SVG directly as inline JSX (`SampleIcon`, `size = 20` default) on `thingPage` and `CounterScreen`, inheriting Pi Roam’s `--semantic-color-*` light and dark tokens.

## Enable

```sh
pi-roam plugin on rcarmo.sample
```
