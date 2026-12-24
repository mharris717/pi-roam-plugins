# Editor

Edit code, configuration and Markdown files right in the File pane, on this device or any machine Pi Roam reaches. Open a file from the Files pane or from a path in an answer: it shows in **Edit**, a [CodeMirror 6](https://codemirror.net/) editor coloured by Pi Roam's own code theme. Markdown and HTML files open rendered, with **Edit** one step away in the menu at the pane's foot.

[![The Edit view of the File pane](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/editor.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/editor.png)

## Edit and save

- Press Cmd/Ctrl+S or **Save** to write the file. **Revert** takes back every unsaved change, and one undo brings them back.
- Cmd/Ctrl+F finds and replaces. Tab indents: with tabs in a file that uses them, with spaces otherwise. Press Escape and then Tab to move the focus out of the text.
- Files keep their line endings, their byte-order mark and their permissions.
- Unsaved text is kept while you look at other files or panes, for as long as the page is open, also if the plugin is turned off and on or updated meanwhile. A chip under the message field names each file whose unsaved text isn't on screen, also after you closed its tab, and opens it again. Closing the page asks first.
- A file reopens at the cursor and scroll you left it at, for as long as the page is open. Pi Roam opens a link to a line in **Source**, with the line marked; choose **Edit** in the menu at the pane's foot and the cursor is on that line.

Edit opens JavaScript, TypeScript, Python, Go, Rust, JSON, YAML, TOML, SQL, HTML, CSS, Markdown, XML, shell, C, C++, C#, Java, Kotlin, Swift, Ruby, Lua, PowerShell, diff, INI and plain text files of up to 1 MiB, in UTF-8. Pi Roam picks a file's views by its extension, so files without one, such as `Dockerfile` or `.gitignore`, show in Source only. Pi Roam orders a file's views by the plugins' names and shows the first: Markdown and HTML open rendered, SVG files in the Draw.io plugin's **Drawing** if that is on, and everything else, CSV included, in Edit. The menu at the pane's foot has the other views.

## When an agent edits the same file

The editor follows the file on disk. A file you haven't changed updates as the agent writes it. If you have unsaved changes, nothing is replaced: the editor says that the file changed, and you choose **Discard mine and load it** or **Overwrite with mine**. To decide change by change, press the compare button above the text: it marks what differs from the version on disk, and **Use disk version** takes one change over. From the keyboard, F7 and Shift+F7 move between the changes, and Cmd/Ctrl+Alt+Enter takes the one at the cursor. Compare works for your own unsaved changes too. Every save names the version you started from, and the server writes nothing if the file has a newer one.

If the file is deleted, the editor says so. If its machine can't be reached, saving says so. Your text is kept either way.

[![A file changed on disk while it had unsaved changes](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/editor-conflict.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/editor-conflict.png)

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  You["`**Save**
Text and its version`"] --> Check["Compare with disk"]
  Agent["Agent's edit"] --> Disk["File on the machine"]
  Disk --> Check
  subgraph Outcome["Result"]
    Same["Same version: written"]
    Newer["Newer version: you choose"]
  end
  Check --> Same
  Check --> Newer
```

A program that writes the file in the instant between that comparison and the write is the one case it can't see.

## Ask the agent about code

Select some lines and press the message button above the text. The file's path, the line numbers and the code go into the session's message field, ready for your question. With nothing selected, it adds the file's path alone. The button shows while the session's message field does.

[![Selected lines in the message field](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/editor-message.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/editor-message.png)

## Who can save

Saving needs **Use** on the machine, as uploading does. With **See** alone you can open the files of the session's folders, marked **Read only**.

## Settings

Open your settings and choose **Editor**, press the gear above the text, or run **Open editor settings…** from Cmd/Ctrl+K. They follow you to every browser:

- **Vim keys**: normal, insert and visual modes. `:w` saves.
- **Wrap long lines**: on unless you turn it off.
- **Show whitespace**: marks spaces and tabs, and highlights trailing whitespace.
- **Text size** and **Tab size**.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.editor
```
