# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.telemetry` (`Telemetry`): exports recorded session, subagent, compaction, prompt-cache, and model-tool token metrics to a Graphite Carbon TCP receiver.
- Added owner-only settings and live queue status under **Your preferences -> Telemetry** (`Open telemetry settings...` in `Cmd+K` / `Ctrl+K`) with **Test connection**, **Flush now**, and **Discard pending exports** actions.
- Added private SQLite counter deduplication and a 7-day / 10 MiB Carbon retry spool with destination/prefix/instance change protection.
