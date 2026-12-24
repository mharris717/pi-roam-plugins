# Draw.io

Opens `.drawio`, `.dio`, and `.drawio.svg` files as live diagrams in the File pane, so you and your agents can edit the same architecture diagram at the same time.

## Features

- **The full draw.io editor in the File pane:** Open a diagram from **Files**, a file chip, or a link in the conversation and edit it with draw.io's own shapes, connectors, pages, and undo. What you draw lands in the file a moment later, with no Save button.
- **Agent edits appear while you draw:** When an agent writes to the open file, its changes show up within about two seconds and your selection stays. Edits made on both sides are merged cell by cell and attribute by attribute; where both set the same attribute, your drawing wins, and a cell one side deleted stays if the other side changed it.
- **Plain XML that diffs:** Files are saved uncompressed with one element per line, so agents can edit them as text and Git shows what moved. Older compressed diagrams open as they are and are saved as plain XML on your first edit. Opening a file never changes it.
- **SVG files that hold a diagram:** A `.drawio.svg` or `.dio.svg` file is drawn again on every save and stays a normal picture everywhere else. An SVG without a diagram shows as a picture, never as a document that runs scripts.
- **View only where you may only read:** With Read alone on the machine you get draw.io's viewer, following the file live. The bar above the diagram turns its pages and zooms.
- **Follows your theme:** The editor is dark or light with Pi Roam, also when you change **Theme** while a diagram is open.
- **Never writes over a file it can't read:** If a file is broken, half-written, or gone, the pane says why and keeps your unsaved edits until it is back.

## Agent tools

Agents read and write the files with the tools they already have. In code mode the plugin adds two more under `rcarmo__drawio__diagram`, each with its own switch in **Settings**:

| Tool | Description |
| --- | --- |
| `rcarmo__drawio__diagram__validate` | Checks that the XML is well-formed and that pages, cell ids, parents, geometry, and connector ends are right, naming the line, page, and cell of every finding |
| `rcarmo__drawio__diagram__inspect` | Outlines every page: layers, shapes with label, place, size, and style, and connectors with their source and target. Reads compressed diagrams too |

To start a new diagram, ask an agent for one, or open an empty file named `something.drawio` or `something.drawio.svg`.

## How it works

The editor runs in a sandboxed frame with an origin of its own, so draw.io's code reaches nothing of Pi Roam's: not your sign-in, not your sessions, not the page around it. It exchanges the diagram with the File pane as messages. The pane reads and writes the file through Pi Roam's own file access as you, so the server checks your access to the machine on every call.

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

## The editor is included

The plugin ships the browser files of [draw.io](https://github.com/jgraph/drawio) 33.0.9, about 24 MB compressed, with its shape libraries, languages, formulas, and layouts. Your Pi Roam server hands them to the page, so the editor works without internet access and no diagram goes to draw.io's servers: the frame may not connect anywhere. The one thing it loads from elsewhere is a picture that a diagram names by an `https` address.

draw.io's template gallery and its cloud storages are left out. Settings you change in the editor last until you close the file.

draw.io is under the Apache License 2.0; its icons and stencils may not be used in Atlassian products. The details are in `vendor/drawio/NOTICE.md`. This plugin is not affiliated with draw.io.

## Good to know

- Pi Roam's own Canvas is the quicker choice for a sketch in a conversation. Use this plugin when the diagram should be a `.drawio` file that other tools open too.
- A save looks at the file for newer edits right before it lands. An agent's write in the short moment between that look and the landing is overwritten without a message, because Pi Roam's file access can't save only if the file is unchanged. It is rare, and most likely while you and an agent both change the same file without a pause. If an agent's edit is missing, ask it to look at the file again.
- The editor can't print or export a PDF, because it may not write into a window outside its frame, so those menu entries are hidden. Export an SVG or PNG and print that. draw.io's page of keyboard shortcuts is not included.
- Pi Roam picks a viewer by a file name's last extension, so with this plugin on every `.svg` file opens as a picture or diagram first. **Source**, and **Edit** with the Editor plugin on, are still in the viewer menu.
- An agent that edits the diagram inside an `.svg` file changes the diagram, not the picture around it. The picture is drawn again on the next save from the editor. Prefer `.drawio` for diagrams that agents edit.
- If you close the pane within a moment of your last edit to an `.svg`, the diagram is saved and its picture follows on the next save.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.drawio
```
