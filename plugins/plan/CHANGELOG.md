## [0.1.0]

### Added

- One live checklist per session, kept as Markdown of up to 64 KB with at most one step in progress.
- A **Plan** side pane with progress, step marks to press, a field to add steps and a Markdown editor that keeps your draft when the plan changes.
- **Submit plan** and **Continue**, which ask the agent to work on the next step.
- `read`, `patch`, `update`, `edit` and `write` tools for the session's agent, each with a switch under **Agent tools**.
- The plan in the agent's context, sent again only when it changes and always after the conversation so far.
- A contract for other plugins to read a session's plan.
