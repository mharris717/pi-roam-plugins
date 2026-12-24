# Changelog

## [0.1.2] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Set a goal**, in place of the tool's full name and an id.
- The `make` tool's description says when to use it, so an agent with many tools finds it.
- While a tool runs or waits for your approval, its line says so (**Reporting on the goal**), not that it is done.

## [0.1.1] - 2026-12-24

- Fixed scheduled prompts and messages from chat apps that waited behind a turn: they are answered once a limit or a Stop cuts that turn off, not only at the next message.
- Fixed the composer's stop button: it pauses an active goal also while the agent answers something else between two turns.
- A goal that is blocked or has used up a limit is marked as waiting for you, so Notify can tell you.
- A goal's first turn names the goal in the transcript, as later ones do.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.goals` (`Goals`): an objective that a session's agent keeps working on, turn after turn, within token, turn and time limits.
- Added a no-progress stop after three turns in a row without a new result.
- Added the Goal pane beside a session, with live use of each limit and Pause, Resume, Stop and Edit, a chip under the composer, and **Open goal** in `Cmd+K` / `Ctrl+K`.
- Added the agents' `rcarmo__goals__goal__*` tools to make, read, checkpoint, block and complete a goal.
- Added reading of the session's `rcarmo.plan` checklist: open steps in each turn, finished ones as progress, and no completion while steps are open, except those the agent names as other work, which the pane lists.
