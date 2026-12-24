## [0.1.1]

### Fixed

- Unsaved text was lost when the plugin was turned off, or updated, while the page was open. It is there again once the plugin is on.

### Changed

- A file that can't be edited (not UTF-8, or over 1 MiB) says that the menu at the pane's foot may offer another view of it, such as the Office plugin's table of a CSV file.

## [0.1.0]

### Added

- **Edit** view in the File pane for code, configuration, Markdown and plain text files, built on CodeMirror 6 and coloured by Pi Roam's code theme in light and dark.
- Saves that name the version they started from: a file an agent changed meanwhile is never overwritten without asking.
- Comparison with the version on disk, and taking its changes over one by one.
- Adding the selected lines, with their file and line numbers, to the session's message field.
- Live updates of open files as they change on disk, on this device and on remote machines.
- A chip under the message field for each file whose unsaved text isn't on screen.
- Read-only editing view for people without Use on the machine.
- Personal settings for Vim keys, line wrapping, whitespace marks, text size and tab size.
