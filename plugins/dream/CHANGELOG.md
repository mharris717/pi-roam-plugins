# Changelog

## [0.1.2] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Searched Dream notes**, in place of the tool's full name and an id.
- The `query` tool's description says that it holds past work and decisions, so an agent with many tools finds it.
- While a tool runs or waits for your approval, its line says so (**Searching Dream notes**), not that it is done.

## [0.1.1] - 2026-12-24

- Dreams read what a schedule or a goal had an agent do, shown as automatic, so the answers make sense. What a person wrote in a chat app is read as a person's.
- A Dream's own session is archived before its notes are written, so it isn't told as a finished run while a slow folder is written.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.dream` (`Dream`, #2): Dreams by hand and every night that distill recent sessions into Markdown notes, a journal and an index file, and `query` and `get` tools that recall those notes with exact lines and revisions, refusing a passage whose file changed. Sessions start with the notes' list, and the last Dream can be undone.
