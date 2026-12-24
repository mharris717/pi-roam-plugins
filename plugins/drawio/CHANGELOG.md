## [0.1.0]

### Added

- Diagram viewer (`rcarmo.drawio.diagram`) for `.drawio`, `.dio` and `.drawio.svg` files in the File pane: draw.io's editor in a sandboxed frame with an origin of its own, saving to the file as you draw and merging what agents write to it meanwhile, cell by cell.
- View-only mode with page tabs and zoom for people with Read alone, and a plain picture for SVG files that hold no diagram.
- Agent tools `rcarmo__drawio__diagram__validate` and `rcarmo__drawio__diagram__inspect` to check and outline diagram XML, each with a switch in Settings.
- draw.io 33.0.9 itself, served by the plugin: no internet access needed, and no diagram leaves for draw.io's servers.
