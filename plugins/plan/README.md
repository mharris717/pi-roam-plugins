# Plan

Gives every session one live checklist that you and the agent keep together. The agent writes its steps and marks them as it works. You follow and change them in a pane beside the chat.

## The plan pane

Open **Plan** from the **+** menu of a session's tabs, or run **Open plan** from `Cmd+K` / `Ctrl+K`.

- **Follow it:** the top shows how many steps are completed, with a progress bar. Text around the steps is shown as Markdown.
- **Mark a step:** press its mark to go from *Pending* (a ring) to *In progress* (a half-filled circle) to *Completed* (a check), and back. While another step is in progress, a pending one goes straight to *Completed*, so you never stop the step the agent is on.
- **Add a step:** type it into **Add a step** and press `Enter`.
- **Change anything else:** press the pencil to edit the plan's Markdown.
- **Hand it to the agent:** press **Submit plan**, or **Continue** once work has begun. This sends the agent the plan as a message from you, and asks it to go on with the next step. If you are editing, your edit is saved first. If the agent is busy, it gets the message when it finishes, followed by the plan as it is by then if that has changed. Once every step is completed, there is nothing to continue and the button is gone.
- **Start over:** press **Reset** to put the starter plan back.

Changes appear at once for everyone in the session, and the last line says whether the agent or a person made the latest one. Save an edit with its button or `Cmd+S` / `Ctrl+S`. Until then it stays a draft on this device, also when you switch sessions or reload. If the plan changes meanwhile, your draft stays as it is, and you choose whether to save it over the new plan or discard it.

Anyone who can read the session sees the plan. Changing it needs permission to message the agent (Participant or higher).

## How a plan is written

A plan is Markdown of up to 64 KB. Its steps are task list lines, and every other line is kept as you wrote it:

```md
# Move billing to the new queue

> Keep the old cron entry until the last step.

- [x] Read the current job
- [-] Add the queue consumer
- [ ] Switch the flag on
```

A quoted note before the first step is the plan's explanation. `[ ]` is pending, `[-]` in progress and `[x]` completed. One step is in progress at a time: starting another puts the earlier one back to pending.

Every session begins with a five-step starter plan that asks the agent to replace it with the real work. The plan is kept with its session through restarts and conversation resets, and deleted with the session.

## The agent's tools

The session's main agent gets these tools in the `rcarmo__plan__tools` namespace. Subagents do not get them.

| Tool | What it does |
| --- | --- |
| `read`, or `get` | Reads the plan as Markdown and as a list of steps |
| `patch` | Adds, changes and removes single steps, named by number or text |
| `update` | Replaces the explanation and all steps, keeping the heading |
| `edit` | Edits the Markdown by exact text |
| `write`, or `set` | Writes the whole plan as Markdown |

Each change is made whole or not at all. A change that names steps by number, or replaces the whole plan, is refused if anyone else changed the plan since the agent last saw it. A script that only reads the plan on the way does not count as seeing it. So a rewrite does not drop a change the agent has not seen, and removing a step does not shift the agent's mark onto another one. The agent can also pass the `revision` it read to have any change checked this way.

Switch each tool off under **Agent tools** in a place's Settings. Each name has its own switch, so to take away reading, switch off both `read` and `get`. The agent is then not told the plan either.

## How the agent follows your changes

When the plan has changed, by your hand or the agent's, the agent's next request adds the new text to the conversation as a message of its own, which the transcript leaves out. Earlier messages are never rewritten, so the provider's prompt cache for them stays valid with any model. An unchanged plan is not sent again. Of a plan longer than 8,000 characters, the agent is told the start and reads the rest with `read`.

Pi Roam cannot yet hide such a message fully. It leaves a small gap in the transcript and splits the steps of a run it falls in. With the plugin turned off, earlier plan messages show up as messages from "Someone".

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Pane["`**Plan pane**
Mark, add, edit`"]
  Tools["`**Agent tools**
Write, patch, update`"]
  Plan["`**Session plan**
On the Pi Roam server`"]
  Everyone["`**Everyone's pane**
Live`"]
  Next["`**Next request**
Added at the end`"]
  Pane --> Plan
  Tools --> Plan
  Plan --> Everyone
  Plan -->|"If changed"| Next
```

## For other plugins

`@rcarmo/pi-roam-plugin-plan/contract` has `SessionPlan`, a session's live plan. Server code can read it once with `readSessionPlan` from `@rcarmo/pi-roam-plugin-plan/contract.server`.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.plan
```
