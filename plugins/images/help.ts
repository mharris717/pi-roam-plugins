// What `help` answers: how to use `process` and `inpaint`, whole, for a script to print once.

export const HELP = `# Image tools

Paths are relative to the conversation's folder, or absolute. Reads JPEG, PNG, WebP, GIF, AVIF and SVG, by content and not by name. Writes PNG, JPEG, WebP, GIF and AVIF. An existing file is never replaced without \`overwrite: true\`. Limits: 64 MiB a file, 50 megapixels over all frames, 16384 pixels a side, 500 frames, 256 MiB for all files of a call. A call that computes over 2 minutes is stopped with nothing written; two compute at once and others wait.

## process({ input, output?, overwrite?, format?, steps?, quality?, background?, svg?, sheet?, frame?, delay?, loop? })

Answers \`{ path, format, width, height, frames, duration?, alpha, bytes }\` (\`duration\` in milliseconds, for an animation). The format is \`output\`'s extension; pass \`format\` only for a name without one (a \`format\` that contradicts the extension is refused). With no steps it only converts. Without \`output\` it writes nothing and answers what the one \`input\` is.

\`steps\` run in order, on every frame. Size and place:

- \`{ op: "resize", width?, height?, fit?, background?, enlarge? }\`: one side keeps the shape. With both, \`fit\` is \`inside\` (default: the largest that fits), \`outside\` (the smallest that covers), \`cover\` (fills, cut from the middle), \`contain\` (fits, padded with \`background\`, transparent by default) or \`fill\` (stretched). \`enlarge: false\` never scales up.
- \`{ op: "crop", x, y, width, height }\`
- \`{ op: "trim", tolerance? }\`: cuts the border that looks like the top left pixel (\`tolerance\` 0 to 255, 10 by default).
- \`{ op: "extend", top?, right?, bottom?, left?, background? }\`: adds pixels around, transparent by default.
- \`{ op: "rotate", degrees, background? }\`: clockwise. Any angle; the canvas grows to hold it.
- \`{ op: "flip", axis }\`: \`horizontal\` or \`vertical\`.
- \`{ op: "affine", matrix: [a, b, c, d], background? }\`: moves (x, y) to (ax + by, cx + dy).

Layers and transparency:

- \`{ op: "composite", image, gravity?, x?, y?, width?, height?, opacity? }\`: draws another image on top, at \`gravity\` (\`northwest\` by default) moved by x, y.
- \`{ op: "text", text, size?, color?, outline?, bold?, gravity?, margin? }\`: white 24 pixel letters at the \`southeast\` by default. \`outline\` is a colour around the letters, to read on any photo.
- \`{ op: "mask", mask, invert? }\`: white keeps, black hides. The mask must be the image's size.
- \`{ op: "clear", color?, tolerance? }\`: makes a colour (white by default) transparent.
- \`{ op: "flatten", background? }\`: no transparency left.
- \`{ op: "channel", channel }\`: \`red\`, \`green\`, \`blue\` or \`alpha\` as a grey picture.

Colour and detail:

- \`{ op: "adjust", brightness?, contrast?, saturation?, hue?, gamma? }\`: multipliers, 1 changes nothing; \`hue\` in degrees.
- \`{ op: "greyscale" }\`, \`{ op: "negate" }\`, \`{ op: "normalize" }\` (stretches the levels), \`{ op: "clahe", tiles? }\` (local contrast), \`{ op: "tint", color }\`, \`{ op: "threshold", value? }\` (128)
- \`{ op: "blur", sigma? }\` (3), \`{ op: "sharpen", sigma? }\` (1), \`{ op: "median", radius? }\` (1: removes specks)

Gravities: \`center\`, \`north\`, \`south\`, \`east\`, \`west\`, \`northeast\`, \`northwest\`, \`southeast\`, \`southwest\`.

Colours: \`#rgb\`, \`#rrggbb\`, \`#rrggbbaa\`, \`white\`, \`black\`, \`transparent\`.

- \`quality\` (1 to 100): JPEG, WebP and AVIF. WebP at 100 is lossless.
- \`background\`: what a JPEG shows for transparency (white by default).
- \`svg: { width?, height? }\`: the size an SVG is drawn at. Set it here rather than resizing: it stays sharp. Text uses the bundled DejaVu fonts: \`font-family\` \`sans-serif\`, \`serif\` or \`monospace\`, each also bold and italic (not the \`font\` shorthand). Scripts they lack, such as Chinese or Japanese, draw as boxes. Pictures an SVG links to are not loaded.
- GIF: \`input\` may be a list, each image a frame (all one size), or a sprite sheet cut by \`sheet: { columns?, rows?, count? }\`, row by row. \`delay\` is milliseconds a frame, or a list with one for each; \`loop\` how often it plays (0: forever; a GIF read keeps its own). An animated input keeps its frames in a GIF; any other format takes one, \`frame\` (0 by default). An animated PNG is read as its first frame.
- An \`output\` with \`{n}\` in it, as \`frames/{n}.png\`, writes every frame to a file of its own and answers \`paths\`.
- Metadata such as location is removed; orientation is applied; a colour profile is kept, except in a GIF.

## inpaint({ provider, model, image, mask, prompt, output, overwrite?, format?, quality?, padding?, feather?, size? })

Has an image model redraw what \`mask\` marks white; every black pixel keeps its value (write PNG or lossless WebP to keep it in the file too). The mask has the image's shape. Get \`provider\` and \`model\` from \`tools.pi__model_tools__tools__models({ type: "image" })\`; its \`input\` must have \`image\`. \`padding\` is the context around the mask the model sees, \`feather\` the soft edge inside the mask, both in pixels. Costs a model call and can take minutes (\`timeout_ms\`). Answers \`{ stopReason, path, width, height, bytes, region }\`; a provider's failure is no throw: check \`stopReason\` and \`errorMessage\`.

## Examples

\`\`\`ts
const process = tools.rcarmo__images__tools__process;
// What an image is.
await process({ input: "photo.jpg" });
// A thumbnail, a square avatar and a sharp icon.
await process({ input: "photo.jpg", output: "thumb.webp", quality: 80, steps: [{ op: "resize", width: 640, height: 360 }] });
await process({ input: "me.png", output: "avatar.png", steps: [{ op: "resize", width: 256, height: 256, fit: "cover" }] });
await process({ input: "logo.svg", output: "logo.png", svg: { width: 1024 } });
// A badge in the corner and a label.
await process({ input: "photo.jpg", output: "marked.jpg", steps: [
  { op: "composite", image: "badge.svg", width: 120, gravity: "southeast", x: -20, y: -20 },
  { op: "text", text: "Preview", size: 32, outline: "black", gravity: "north" },
] });
// Images to an animation, a sprite sheet to an animation, an animation to images.
await process({ input: ["1.png", "2.png"], output: "loop.gif", delay: 200 });
await process({ input: "walk.png", output: "walk.gif", sheet: { columns: 8 }, delay: 80 });
await process({ input: "loop.gif", output: "frames/{n}.png" });
\`\`\`
`;
