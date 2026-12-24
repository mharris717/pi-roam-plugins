## [0.1.1]

### Fixed

- A session that the Dream plugin made to write its notes is no longer told a plan: it came last, after the text to consolidate, and asked for work that an agent without tools can't do.

## [0.1.0]

### Added

- One live checklist per session, kept as Markdown of up to 64 KB with at most one step in progress, begun from a starter plan.
- A **Plan** side pane with progress, step marks to press, a field to add steps, **Reset**, who changed the plan last, and a Markdown editor that keeps your draft when the plan changes, you switch sessions or reload.
- **Submit plan** and **Continue**, which send the agent the plan and ask it to go on with the next step.
- `read` (or `get`), `patch`, `update`, `edit` and `write` (or `set`) tools for the session's agent, each with a switch under **Agent tools**.
- A change by step number, or of the whole plan, is refused when someone else changed the plan since the agent last saw it.
- The plan in the agent's conversation, added again only when it changes and without rewriting earlier messages, so prompt caches stay valid with any model.
- A contract for other plugins to read a session's plan.
