# Usage

Shows what every session on your Pi spends: tokens, prompt-cache efficiency, prompts billed twice and API-equivalent cost per provider, model, workspace and session, with a monthly budget to measure it against. The Pi owner opens the app from **Switch app** or with **Open usage** in `Cmd+K` / `Ctrl+K`. Everyone with access to a session can add the **Usage** pane beside its chat.

![The Usage app with a budget burn chart, totals, cost per day and a provider table, filled with sample data](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/usage-app.png)

## Features

- **Budget burn:** Set **Monthly budget (USD)** to see the month's running spend against it. The app projects the month from the average daily cost so far and says when you are on course to go over. A budget only informs: it never stops a session.
- **Cost over time:** Pick **Today**, **7 days**, **30 days**, **Month** or **All**. Point at a chart or use the arrow keys to read one day, or open **Show figures** for a table.
- **Cache hit rate:** The share of prompt tokens read from the provider's cache, for the period and for every row below it.
- **Cache re-billed:** Finds requests that paid again for prompt tokens the request before them had cached, and what that cost, by cause.
- **Providers and models:** Tokens and cost of each provider and its models. Filter them by name to add up only what matches. Logins of the same provider count together, and each compatible endpoint has its own row. Model-calling tools such as `classify` show under **Tools**.
- **Workspace rollups:** Each workspace includes the projects and sessions below it, followed by the ten most expensive sessions. Deleted sessions keep their usage and last known name.
- **Session pane:** One session's totals, models and latest cache misses. Open it with **Open session usage** in `Cmd+K` / `Ctrl+K` or from the **+** menu beside the chat.
- **Agent tool:** Agents can read the ledger from a script with `rcarmo__usage__ledger__read`, for their own session or every session they can see. Turn it off in **Settings**, under **Agent tools**, **Usage ledger**.

## What counts

Main conversations, forks, subagents, compactions and prompt-cache refreshes all count. Costs are the model catalogue's API prices, so a subscription may bill differently. A model without a price shows **No price** and adds nothing to the cost.

Days follow the server's time zone. Usage from before you turned the plugin on is counted once its session opens again, on the days its answers were given. What no answer explains, such as an old compaction, has no date, so it only shows under **All** and never counts against the budget.

## Cache re-billed

Providers charge much less for a prompt they still have cached. A request counts as re-billed when more than 1,024 tokens that the request before it left in the cache were charged again. Smaller differences are noise. The cost is what those tokens cost this time. The first request of a conversation and the first after a compaction or an edit never count.

| Cause | Meaning |
| --- | --- |
| **Model switched** | The request went to another provider or model, which has a cache of its own. |
| **Cache expired while idle** | More than 5 minutes passed since the last request, or an hour where the longer cache was asked for. |
| **Instructions or tools changed** | The start of the prompt was no longer the same. |
| **No clear cause** | None of these. The provider may have dropped the cache early. |

## How it works

It only reads what sessions already recorded and never sends a model request of its own. Each session reports its running totals and cache misses to the server after an answer. The server books only what was added since the last report, so a restart or a reload never counts anything twice. Counts, costs and names stay in a private SQLite file on your Pi. Prompts and responses are never stored, and nothing is sent anywhere.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Turns["`**Conversations**
Answers and compactions`"]
  Tools["`**Model tools**
Classify and images`"]
  subgraph Server["Pi Roam server"]
    Ledger["`**Daily ledger**
Only what was added`"]
  end
  App["`**Usage app**
Owner only`"]
  Pane["`**Session pane and agent tool**
Only sessions you can see`"]
  Turns --> Ledger
  Tools --> Ledger
  Ledger --> App
  Ledger --> Pane
```

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.usage
```
