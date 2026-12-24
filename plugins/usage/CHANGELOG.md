# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.usage` (`Usage`): an owner-only app with tokens, cache hit rate and API-equivalent cost per provider, model, workspace and session.
- Added a monthly budget with a burn chart and an end-of-month projection.
- Added detection of prompt-cache misses, labelled **Cache re-billed**, with their cost and cause.
- Added a **Usage** pane beside a session's chat and the agent tool `rcarmo__usage__ledger__read`.
- Added periods from today to all time with keyboard-readable charts, and a provider and model filter.
