## [0.1.2]

### Changed

- What the agent did with a tool reads as a short line in the session, such as **Checked a diagram**, in place of the tool's full name and an id.
- While a tool runs or waits for your approval, its line says so (**Checking a diagram**), not that it is done.

## [0.1.1]

### Fixed

- A diagram no longer moves out of sight when you show another view of its file, such as **Source** or the Editor plugin's **Edit**, and come back.
- An SVG shown as a plain picture is drawn again when its file changes.

## [0.1.0]

### Added

- Diagram viewer (`rcarmo.drawio.diagram`) for `.drawio`, `.dio` and `.drawio.svg` files in the File pane: draw.io's editor in a sandboxed frame with an origin of its own, saving to the file as you draw and merging what agents write to it meanwhile, cell by cell.
- View-only mode with page tabs and zoom for people with Read alone, and a plain picture for SVG files that hold no diagram.
- Agent tools `rcarmo__drawio__diagram__validate` and `rcarmo__drawio__diagram__inspect` to check and outline diagram XML, each with a switch in Settings.
- draw.io 33.0.9 itself, served by the plugin: no internet access needed, and no diagram leaves for draw.io's servers.
