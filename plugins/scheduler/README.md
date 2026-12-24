# Scheduler

Sends prompts to Pi Roam sessions on a schedule: a cron expression, an interval, or once at a set time, with quiet hours, a mute, a model of its own for each task, and a log of every run. Make a task from **New thing → Scheduled task**, from the **Schedules** pane beside a session, or by asking an agent.

## Features

- **Three kinds of schedule:** Five-field cron (`30 9 * * mon-fri`, or `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`), every so many minutes, or once, each on an IANA time zone's clock through its daylight-saving changes. The form shows the next run as you type.
- **Quiet hours:** A run due inside them waits for their end, one run however many came due, or is skipped.
- **Pause, mute and Run now:** Pause stops the schedule. Mute keeps it and logs each run without sending it, so nothing runs. **Run now** sends at once, whatever the schedule.
- **A model of its own:** A task can run on another model its session is offered. The session switches to it once nothing runs there, and back afterwards. A message someone sends there meanwhile is answered by the task's model too.
- **A run log:** The newest 50 runs of each task, with what became of each and why: done, failed, stopped, skipped, or unknown.
- **Agent tools:** Agents list, make, update, pause, resume, run and remove tasks through Code Mode, within their role.
- **Limits for work nobody watches:** A task runs once at a time, stops by itself after five failed runs in a row, and a session at work on a scheduled run can't make more tasks.

## How it works

The server keeps tasks and runs in SQLite and wakes when the next one is due. Each occurrence is written as a run before anything is sent, and a run is handed out under a lease with a fence, so a restart or a slow send can't send it twice. The prompt arrives in the session as an input from the plugin (`<sender kind="plugin">`), and the session's worker reports how the run ended.

A run cut off by a crash or a restart carries on when its session does, on the prompt it already has. When it can't be told whether a prompt arrived, or how its run ended, the run is logged as unknown and is never sent again by itself. Runs that came due while the server was down are sent once, late.

A prompt that comes due while the session works waits for that run to end. It then runs even when that run failed or someone stopped it: a stop ends the run under way, not the work scheduled after it. To hold that back too, pause or mute the task: a prompt that still waits is taken back, and its run is logged as skipped. One sent by **Run now** stays.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  subgraph Make["Who sets tasks"]
    People["`**People**
Form · Schedules pane`"]
    Agents["`**Agents**
Code Mode tools`"]
  end
  Store["`**Pi Roam server**
SQLite · lease and fence`"]
  Session["`**Target session**
Prompt · answer`"]
  Log["`**Run log**
Status · why`"]
  People --> Store
  Agents --> Store
  Store -->|"When due"| Session
  Session -->|"Outcome"| Log
```

## Roles

A task is a thing: it lives in a session, a project or at the top, and its place's roles apply to it.

| Tick | Role | What it allows |
| --- | --- | --- |
| Read | Viewer | See the task and its runs, if they can open its session |
| Pause and run | Participant | Pause, resume, and run now, if they can send to its session |
| Edit | Editor | See it, pause it, and change what it sends, where and when |

A task above a session is listed in every session below it, and people and agents who only have that session count as Participants of the task. So the role alone isn't enough. Someone who can't open the session a task sends to sees its name and nothing else, not the prompt or the runs. Someone who can't send there can't run, pause or resume it. An agent can do so for its own session, and for another only where it is Admin. The Editors of the task's own place always see it and can pause it.

Whoever makes or edits a task answers for it and must be allowed to send to its session. A task with a model of its own also needs them to be allowed to change that session's model. Both are checked again before every run, and the task stops once they no longer hold.

A task may send to any session its author may send to, also one outside the place it lives in. The form offers the sessions at or below that place; an agent or another plugin can name any. An agent may schedule for its own session, and for another only where it is Admin.

## Agent tools

| Tool | What it does |
| --- | --- |
| `rcarmo__scheduler__task__list` | Lists the tasks here and above, each with its next run |
| `rcarmo__scheduler__task__make` | Makes a task; a one-time task also takes `+45m`, `+2h` or `+3d` |
| `rcarmo__scheduler__task__update` | Changes the prompt, session, schedule, quiet hours, model or mute |
| `rcarmo__scheduler__task__pause` / `rcarmo__scheduler__task__resume` | Stops the schedule, and starts it again from now |
| `rcarmo__scheduler__task__run_now` | Runs a task at once |
| `rcarmo__scheduler__task__runs` | Answers a task's newest runs |
| `rcarmo__scheduler__task__remove` | Removes a task and its log |

## For other plugins

A plugin that wants regular work makes a scheduled task from its server code rather than keep a timer of its own. The task sends its prompt as that plugin's server, and people see, pause and edit it like any other. With a `key`, making it again answers the one there.

```ts
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { TaskKind } from "@rcarmo/pi-roam-plugin-scheduler/contract";

await makeThing(await ctx.get(Things, {}), TaskKind, {
  workspace: session,
  name: "Nightly tidy",
  input: {
    session,
    prompt: "Tidy your notes.",
    schedule: { kind: "cron", expression: "0 3 * * *" },
    timezone: "Europe/Lisbon",
  },
  by: { kind: "plugin", plugin: "acme.tidy", name: "nightly" },
}, ctx);
```

A task only sends prompts: work with no session, such as a backup run by server code, needs a session's agent to start it with a tool.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.scheduler
```
