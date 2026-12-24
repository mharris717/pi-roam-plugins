# Goals

Gives a session an objective and keeps its agent working on it, turn after turn, until the goal is complete, a token, turn or time limit is used up, or three turns in a row make no progress. Open it from the `+` menu beside a session's chat, or with **Open goal** in `Cmd+K` / `Ctrl+K`.

## Features

- **Always bounded:** A goal starts with a limit of 20 turns unless you choose another. Add a token limit, a time limit, or both. Tokens and time stop a turn while it runs; the last turn allowed may finish. A goal the agent makes for itself always has a turn limit.
- **A no-progress stop:** After three turns in a row that report no new result, the goal is blocked and waits for you. Repeating the last checkpoint's words doesn't count as progress, and turns that fail count against it too, with the reason shown.
- **Pause, Resume, Stop and Edit:** The Goal pane shows what is used of each limit as it happens. Pause lets the turn under way finish, still within the limits. Stop ends it at once and for good. Edit changes the objective, how to tell it is done, and the limits while the goal waits or runs. The stop button of the session's composer pauses the goal, whatever the agent was at work on.
- **Completion with evidence:** The agent ends a goal by saying what it checked and what that showed, and the pane keeps it. When only a person can unblock the work, the agent says what it needs. Press Resume to have it go on, or answer in the chat: the agent can complete a waiting goal from there.
- **Works with Plan:** With [Plan](https://rcarmo.github.io/pi-roam-plugins/plugins/plan/) on, each turn names the plan's open steps, a finished step counts as progress, and a goal can't be completed while steps of its own are open. For steps that are other work, the agent has to name each one. It leaves them as they are, and the pane lists them under the evidence, so you can check that claim. Goals reads the session's plan and keeps no copy of it. Plan's untouched starter steps don't count.
- **Nobody has to watch:** A goal goes on with the page closed and after a server restart. With [Notify](https://rcarmo.github.io/pi-roam-plugins/plugins/notify/) on, a goal that is blocked or has used up a limit sends an alert that it is waiting for you.

## How it works

The Pi Roam server keeps each goal, its limits and its count, and is the only one to change them. The session's worker starts a turn once the session is quiet, so it never talks over you or a subagent, and reports what the turn used. The agent reports its result with a checkpoint. The agent is told the goal in a message of its own, once and again when you change it, so the model provider's prompt cache stays in use.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Person["`**You**
Pause · Resume · Stop · Edit`"]
  Goal["`**Pi Roam server**
Goal, limits, no-progress count`"]
  Worker["`**Session worker**
Starts a turn when quiet`"]
  Agent["`**Agent**
Works, then reports`"]
  Plan["`**Plan**
Open and finished steps`"]
  Person --> Goal
  Goal -->|"Active"| Worker
  Worker --> Agent
  Agent -->|"Checkpoint · Block · Complete"| Goal
  Plan -.-> Worker
```

Tokens are what the models read for the first time and wrote, in every conversation of the session while the goal is active or its last turn still runs, subagents included. Input served from a prompt cache isn't counted. A limit is checked after each model request, so the count can end a little over it. What a scheduled prompt or your own message uses while the goal is active counts too. A scheduled prompt or a message from a chat app that waited behind a turn is answered once that turn ends, also when a limit or **Stop** in the pane cut it off. A message you typed yourself comes back to your composer when a turn is cut off, as after any stop.

Pi Roam cannot yet hide the message that tells the agent its goal fully. It leaves a small gap in the transcript and splits the steps of a run it falls in. With Goals turned off, earlier ones show up as messages from "Someone".

Without Plan installed, the server log has one `unbound_long` line per session that names `rcarmo.plan.session`. It is harmless.

## Statuses

| Status | What it means | What comes next |
| --- | --- | --- |
| Active | The agent is given its turns | It goes on by itself |
| Paused | You paused it, stopped its turn, or raised the limit it had reached | Resume |
| Blocked | Three turns without progress, or the agent needs something from you | Resume once you have seen to it, or have the agent finish it in the chat |
| Limit reached | Its tokens, turns or time are used up | Raise or clear the limit, then Resume |
| Complete | The agent showed that the goal is reached | Set a new goal |
| Stopped | You ended it | Set a new goal |

## Agent tools

Agents use these in Code Mode. Only people pause, resume, stop or edit a goal.

| Tool | What it does |
| --- | --- |
| `rcarmo__goals__goal__make` | Sets a goal when someone asks for one |
| `rcarmo__goals__goal__read` | Reads the goal, its limits and what is used |
| `rcarmo__goals__goal__checkpoint` | Reports a turn's result, and whether it is progress |
| `rcarmo__goals__goal__block` | Stops the goal until a person helps |
| `rcarmo__goals__goal__complete` | Ends the goal as reached, with the evidence and the plan's open steps that are other work |

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.goals
```
