# Changelog

## [0.1.1]

### Fixed

- SVG files that use CSS variables or `light-dark()` colours, such as those draw.io writes, are drawn in their light colours instead of black.
- draw.io's "Text is not SVG - cannot display" line is left out of the pictures made from its files.
- The gallery shows large SVG files with HTML labels, such as draw.io's, instead of "No preview".

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.images` (`Images`): image tools for agents and an **Images** pane beside each session.
- Added `rcarmo__images__tools__process` and `rcarmo__images__tools__help`: an image pipeline (geometry, layers, text, colour, filters, SVG drawing, GIF making and splitting, image facts) in WebAssembly with bundled fonts, refusing to replace a file without `overwrite: true`.
- Added `rcarmo__images__tools__inpaint`: an image model redraws the masked region, and every unmasked pixel keeps its value.
- Added the gallery, the comparison with its wipe and loupe, and the mask editor with brush, box and eraser.
- Added the **Image tools** switches under **Settings -> Agent tools**.
