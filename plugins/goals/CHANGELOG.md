# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.goals` (`Goals`): an objective that a session's agent keeps working on, turn after turn, within token, turn and time limits.
- Added a no-progress stop after three turns in a row without a new result.
- Added the Goal pane beside a session, with live use of each limit and Pause, Resume, Stop and Edit, a chip under the composer, and **Open goal** in `Cmd+K` / `Ctrl+K`.
- Added the agents' `rcarmo__goals__goal__*` tools to make, read, checkpoint, block and complete a goal.
- Added reading of the session's `rcarmo.plan` checklist: open steps in each turn, finished ones as progress, and no completion while steps are open, except those the agent names as other work, which the pane lists.
