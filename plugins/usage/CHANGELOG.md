# Changelog

## [0.1.1] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Read the usage ledger**, in place of the tool's full name and an id.
- While a tool runs or waits for your approval, its line says so (**Reading the usage ledger**), not that it is done.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.usage` (`Usage`): an owner-only app with tokens, cache hit rate and API-equivalent cost per provider, model, workspace and session.
- Added a monthly budget with a burn chart and an end-of-month projection.
- Added detection of prompt-cache misses, labelled **Cache re-billed**, with their cost and cause.
- Added a **Usage** pane beside a session's chat and the agent tool `rcarmo__usage__ledger__read`.
- Added periods from today to all time with keyboard-readable charts, and a provider and model filter.
