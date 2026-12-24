# Changelog

## [0.1.2] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Made a scheduled task**, in place of the tool's full name and an id.
- The `make` tool's description says that it can remind someone, so an agent with many tools finds it.
- While a tool runs or waits for your approval, its line says so (**Making a scheduled task**), not that it is done.

## [0.1.1] - 2026-12-24

- Fixed a prompt that waited behind a run that failed or was stopped: it stayed queued, its run was logged as unknown, and it was then sent along with the task's next one. It now runs once that run has ended.
- Pausing, muting or removing a task takes back its prompt that still waits behind another run.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.scheduler` (`Scheduler`): sends prompts to sessions on a cron expression, an interval, or once, in any IANA time zone, with quiet hours, a mute, and a model override for each task.
- Added the scheduled task thing with its next run, run log, and **Run now**, **Pause**, **Resume** and **Edit** actions, a **Schedules** pane beside each session, and scheduled prompts shown as such in transcripts.
- Added `rcarmo__scheduler__task__*` Code Mode tools: `list`, `make`, `update`, `pause`, `resume`, `run_now`, `runs` and `remove`.
- Added leased and fenced dispatch from a private SQLite store: an uncertain send is logged and never repeated, and a task stops by itself after five failed runs in a row.
