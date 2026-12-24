# Changelog

## [0.1.1] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Ran a trial**, in place of the tool's full name and an id.
- While a tool runs or waits for your approval, its line says so (**Running a trial**), not that it is done.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.autoresearch` (`Autoresearch`): an agent improves a measurable number by trial and error, each trial benchmarked in a git worktree of its own.
- Added the `rcarmo.autoresearch.experiment` Thing with its objective, benchmark, primary metric and direction, trial log, and live page: scorecard, metric chart, lab notebook, and **Stop** and **Resume**, which reach the agent and the trial under way.
- Added reminders that keep the agent going while trials are left.
- Added the agent tools `start`, `set-limits`, `record-run`, `note`, `status`, `stop`, and `resume`. An improvement that passes the checks becomes a commit on the experiment's branch; anything else is reverted.
- Added protected benchmark files, an optional scope, guard metrics, a second measurement of every gain beside the best, keeping simpler changes that are as good, and advice when the loop is stuck.
