# Images

Lets agents convert, edit and inspect image files with built-in tools, and gives you a gallery beside each session where you compare two images or paint over the part Pi should change. Open it from the **+** menu above a session's side panes.

![The Images pane beside a session: a red mask painted over a mug, the words that say what should replace it, and Send to Pi](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/images-mask.png)

## Features

- **Gallery:** Shows the PNG, JPEG, WebP, GIF, AVIF and SVG files in the folder the conversation works in, or under **Uploads and generated**. It reads the folder again when Pi finishes a turn. Files over 64 MiB show without a preview.
- **Comparison loupe:** Pick two images and select **Compare**. Drag the slider to wipe between them, and move over the picture to see the same spot of both, enlarged 1× to 8×.
- **Mask and edit:** Pick one image and select **Mask and edit**. Paint the part to change, draw a box over it, or invert the mask, then say what should be there and select **Send to Pi**. The edited copy lands next to the original. Shortcuts on the picture: `B` paint, `R` box, `E` erase, `[` and `]` brush size, `Ctrl+Z` / `Cmd+Z` undo.
- **Image processing for agents:** Resize, crop, trim, rotate, composite, label, recolour, blur, sharpen and convert files, draw SVG with bundled fonts, turn images or a sprite sheet into an animated GIF, and split one into frames. It runs in WebAssembly, so the result doesn't depend on what the machine has installed, and in a thread of its own, so the session stays responsive and **Stop** ends it at once.
- **Originals stay:** No tool replaces an existing file unless the call says `overwrite: true`. Location and camera data are left out of every file written.
- **Switches:** Turn each tool off for a workspace under **Settings -> Agent tools -> Image tools**.

## How it works

**Send to Pi** posts a message with the picture and its mask. The agent picks an image model and calls the inpaint tool, which sends the model only the marked region with some of its surroundings. The answer is blended back inside the mask, so every pixel you left unpainted keeps its exact value in the PNG it writes.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  subgraph Browser["Images pane"]
    Mask["`**Mask and edit**
Picture · mask · words`"]
  end
  subgraph Worker["Session worker"]
    Inpaint["`**Inpaint**
Cut region · blend back`"]
    Process["`**Process**
Steps in WebAssembly`"]
  end
  Agent["`**Pi**
Picks the image model`"]
  Model["Image model"]
  File["`**New file**
Next to the original`"]
  Mask --> Agent
  Agent --> Inpaint
  Agent --> Process
  Inpaint --> Model
  Inpaint --> File
  Process --> File
```

Editing a masked region needs a model provider with an image model that accepts pictures, and each edit is a paid call. Pi Roam 1.11.0 stops listing an OpenRouter key's image models once it has fetched that key's own model list, so an edit through OpenRouter can fail with no image model found. Everything else works without a model provider.

## Agent tools

Agents call these from Code Mode. `help` prints every step and option.

| Tool | What it does |
| --- | --- |
| `rcarmo__images__tools__help` | The guide: steps, formats, limits and examples |
| `rcarmo__images__tools__process` | One image, a list of images or a sprite sheet, through a list of steps into one file; without `output`, only what the image is |
| `rcarmo__images__tools__inpaint` | Redraws what a mask marks white, with an image model |

A file read is at most 64 MiB, 50 megapixels over all its frames, 16384 pixels a side and 500 frames. SVG is read, never written, and drawn in its light colours, each CSS variable with one value for the whole picture (its last light definition), its text in DejaVu Sans, Serif or Sans Mono; scripts those lack, such as Chinese or Japanese, show as boxes. A call that computes for over 2 minutes is stopped with nothing written. A 50 megapixel image takes about 1.1 GB of memory while it is worked on, and two calls can run at once.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.images
```
