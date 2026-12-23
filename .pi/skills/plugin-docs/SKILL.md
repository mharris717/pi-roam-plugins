---
name: plugin-docs
description: Write or review Pi Roam plugin READMEs, changelogs, screenshots and horizontal Mermaid diagrams for this repository. Use when documenting a plugin or checking how its docs render in the catalog and Pi Roam.
---

# Write plugin docs and diagrams

Work from the repository root. Read `AGENTS.md` for plugin rules and `DESIGN.md` for the Pi Mosaic & Wire visual identity. Edit the Markdown in `plugins/<slug>/`, never the generated `docs/` site.

## Check the behaviour first

- Get the title, name, version and facets from `plugin.json`. Check the version against `package.json`.
- Trace one user action through the relevant entry points, contracts and tests. Check labels against `messages.ts` or the UI. Verify defaults, permissions, what crosses the server boundary and what persists after a reload. Omit anything the code does not establish.
- Choose the simplest explanation. Use a screenshot for where to click, a diagram for how data moves or a decision affects several places, and a sentence for a simple action.

## Write the README

1. Start with `# ` followed by the exact manifest title. Write one short paragraph saying what changes for the user and where to find it. The catalog promotes this paragraph to the masthead. Do not repeat the title, icon or introduction.
2. Describe the main actions in sentence case, using the actual menu labels and shortcuts. Mention prerequisites and limits beside the affected action. Avoid internal project names, development history and implementation identifiers that users do not need.
3. Use CommonMark. No raw HTML or relative image links. For screenshots, use descriptive alt text and an absolute URL under `https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/`. Check that the asset exists and contains no private data.
4. For a complex plugin, add `## How it works` or a more specific heading. Explain the important result in prose so readers can follow it without the diagram. Place the Mermaid fence directly below, outside lists and block quotes.
5. For the standard installation section, end with the following block, replacing `rcarmo.example` with the manifest name. The site already shows a copy button and omits this final section when the commands match.

````markdown
## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.example
```
````

For a release, add `## [<version>]` to `CHANGELOG.md` with the user-visible changes. Keep release notes out of the README. Do not bump a plugin version just to illustrate the template.

## Draw a horizontal flow

Use `plugins/subscriptions/README.md` for a server/browser boundary and `plugins/themes/README.md` for several inputs and outputs. Start with one question, then adapt this example:

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Prefs["`**Preferences**
Palette or tint`"] --> Resolve["Resolve theme"]
  Scheme["Light or dark"] --> Resolve
  subgraph Browser["Browser"]
    UI["Interface colours"]
    Cache["Saved theme"]
  end
  Resolve --> UI
  Resolve --> Cache
```

- Use `flowchart LR` and keep `curve: step` in the fence. Pele draws orthogonal connectors with rounded turns. Use rectangular nodes and named subgraphs. The catalog sets the corner radius to 8px and supplies light and dark colours. Do not set fills, fonts, SVG paths or script tags in Markdown.
- Put inputs on the left, the decision or service in the middle, and results on the right. Group only real boundaries. Keep external services outside the server. Label an arrow only when the direction alone is ambiguous.
- Use short labels. For two lines, use a Mermaid Markdown string with a literal newline as above, not an HTML break. Split an overcrowded flow rather than shrinking the type.

## Verify before submitting

From the repository root, run `bun run sync:catalog` if metadata changed, then:

```sh
bun run build:site
bun run check
bun run test
```

Open `docs/plugins/<slug>/index.html` in a browser. Inspect light and dark modes at 1440px and 390px. At desktop width the diagram should fill the 56rem media frame, wider than the 42rem prose, without scrolling. On phones the frame spans the viewport. Scroll to the final node and check that only the frame scrolls horizontally. Check arrowheads, rounded turns, label contrast, and that no lines cross labels. Verify the lead appears once and the copied command enables the right plugin. Check the original Markdown too: Pi Roam and GitHub read the README, not the generated HTML.
