# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.scheduler` (`Scheduler`): sends prompts to sessions on a cron expression, an interval, or once, in any IANA time zone, with quiet hours, a mute, and a model override for each task.
- Added the scheduled task thing with its next run, run log, and **Run now**, **Pause**, **Resume** and **Edit** actions, a **Schedules** pane beside each session, and scheduled prompts shown as such in transcripts.
- Added `rcarmo__scheduler__task__*` Code Mode tools: `list`, `make`, `update`, `pause`, `resume`, `run_now`, `runs` and `remove`.
- Added leased and fenced dispatch from a private SQLite store: an uncertain send is logged and never repeated, and a task stops by itself after five failed runs in a row.
