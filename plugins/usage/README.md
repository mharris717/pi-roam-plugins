# Usage

Shows what every session on your Pi spends: tokens, prompt-cache efficiency and API-equivalent cost per provider, model, workspace and session, with a monthly budget to measure it against. The Pi owner opens it from **Switch app** or with **Open usage** in `Cmd+K` / `Ctrl+K`.

![The Usage app with a budget burn chart, totals, cost per day and a provider table, filled with sample data](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/usage-app.png)

## Features

- **Budget burn:** Set **Monthly budget (USD)** to see the month's running spend against it. The app projects the month from the average daily cost so far and says when you are on course to go over. A budget only informs: it never stops a session.
- **Cost over time:** Pick **7 days**, **30 days**, **This month** or **All time**. Point at a chart or use the arrow keys to read one day, or open **Show figures** for a table.
- **Cache hit rate:** The share of prompt tokens read from the provider's cache, for the period and for every row below it.
- **Providers and models:** Tokens and cost of each provider and its models. Logins of the same provider count together, and so do all compatible endpoints. Model-calling tools such as `classify` show under **Tools**.
- **Workspace rollups:** Each workspace includes the projects and sessions below it, followed by the ten most expensive sessions. Deleted sessions keep their usage and last known name.

## What counts

Main conversations, forks, subagents, compactions and prompt-cache refreshes all count. Costs are the model catalogue's API prices, so a subscription may bill differently. A model without a price shows **No price** and adds nothing to the cost.

Days follow the server's time zone. Usage from before you turned the plugin on is counted once its session opens again. It has no date, so it only shows under **All time** and never counts against the budget.

## How it works

Each session reports its running totals to the server after an answer. The server books only what was added since the last report, so a restart or a reload never counts anything twice. Counts, costs and names stay in a private SQLite file on your Pi. Prompts and responses are never stored, and nothing is sent anywhere.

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
  Turns --> Ledger
  Tools --> Ledger
  Ledger --> App
```

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.usage
```
