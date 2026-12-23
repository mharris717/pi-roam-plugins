# Draw.io

Opens `.drawio`, `.dio`, and `.drawio.svg` files as live diagrams in the File pane, so you and your agents can edit the same architecture diagram at the same time.

## Features

- **The full draw.io editor in the File pane:** Open a diagram from **Files**, a file chip, or a link in the conversation and edit it with draw.io's own shapes, connectors, pages, and undo. What you draw lands in the file a moment later, with no Save button.
- **Agent edits appear while you draw:** When an agent writes to the open file, its changes show up within about two seconds and your selection stays. Edits made on both sides are merged cell by cell and attribute by attribute; where both set the same attribute, your drawing wins, and a cell one side deleted stays if the other side changed it.
- **Plain XML that diffs:** Files are saved uncompressed with one element per line, so agents can edit them as text and Git shows what moved. Older compressed diagrams open as they are and are saved as plain XML on your first edit. Opening a file never changes it.
- **SVG files that hold a diagram:** A `.drawio.svg` or `.dio.svg` file is drawn again on every save and stays a normal picture everywhere else. An SVG without a diagram shows as a picture, never as a document that runs scripts.
- **View only where you may only read:** With Read alone on the machine you get draw.io's viewer, following the file live.
- **Never writes over a file it can't read:** If a file is broken, half-written, or gone, the pane says why and keeps your unsaved edits until it is back.

## Agent tools

Agents read and write the files with the tools they already have. In code mode the plugin adds two more under `rcarmo__drawio__diagram`, each with its own switch in **Settings**:

| Tool | Description |
| --- | --- |
| `rcarmo__drawio__diagram__validate` | Checks that the XML is well-formed and that pages, cell ids, parents, geometry, and connector ends are right, naming the line, page, and cell of every finding |
| `rcarmo__drawio__diagram__inspect` | Outlines every page: layers, shapes with label, place, size, and style, and connectors with their source and target. Reads compressed diagrams too |

To start a new diagram, ask an agent for one, or open an empty file named `something.drawio`.

## How it works

The editor runs in a sandboxed frame of its own origin and exchanges the diagram with the page as messages. The page reads and writes the file through Pi Roam's own file access as you, so the server checks your access to the machine on every call. The plugin's server part only tells the page which editor to load and allows that one origin in the page's content security policy.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Editor["`**draw.io editor**
Sandboxed frame`"]
  Merge["`**File pane**
Merge cell by cell`"]
  File["`**Diagram file**
.drawio · .dio · .drawio.svg`"]
  Agent["`**Agent**
Edit · Validate · Inspect`"]
  Editor <-->|"Messages"| Merge
  Merge <-->|"Read and save"| File
  Agent -->|"Write"| File
```

## Where the editor comes from

draw.io's web app is about 140 MB, so it is not part of this plugin. By default the browser loads it from `https://embed.diagrams.net/`, draw.io's public host for embedding. The diagram itself stays in your browser and on your machine: it is passed to the frame as a message, and the editor runs in its stealth mode, which turns off the features that contact draw.io's servers.

To keep everything on your own network, serve a copy of [draw.io's web app](https://github.com/jgraph/drawio) and name it in the Pi Roam server's environment before it starts:

```sh
PI_ROAM_DRAWIO_URL=https://drawio.example.com/
```

Serve that copy from a different origin than Pi Roam (another host name or port). On Pi Roam's own origin its scripts could act as you, so the plugin locks it down and it won't start.

## Good to know

- Pi Roam picks a viewer by a file name's last extension, so with this plugin on every `.svg` file opens as a picture or diagram first. **Source** is still in the viewer menu.
- An agent that edits the diagram inside an `.svg` file changes the diagram, not the picture around it. The picture is drawn again on the next save from the editor. Prefer `.drawio` for diagrams that agents edit.
- If you close the pane within a moment of your last edit to an `.svg`, the diagram is saved and its picture follows on the next save.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.drawio
```
