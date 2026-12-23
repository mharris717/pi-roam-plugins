# Telemetry

Exports recorded Pi Roam token, prompt-cache, and API-equivalent cost metrics to a Graphite Carbon server, configured by the Pi owner under **Your preferences -> Telemetry** (`?modal=pi.chrome.me/telemetry`) or from `Cmd+K` / `Ctrl+K`.

## Features

- **Per-provider and per-model interval sums:** Collects committed assistant turns, subagent runs, context compactions, prompt-cache refreshes, and `classify` / `generate-images` model-tool calls across active sessions, resolving `ModelProvider` Things to normalised vendor slugs.
- **New-only accounting without historical backfill:** Enabling **Export token usage** baselines existing conversation counters first so prior history and turns run while disabled are excluded. Forked conversations start from zero and never double-count parent history.
- **Weighted prompt-cache hit and write ratios:** Computes `tokens.prompt`, `cache.hit_percent`, and `cache.write_percent` from interval token sums only when every contributing record reports complete cache counters, omitting unknown counters and unknown catalogue costs rather than emitting misleading zeros.
- **Bounded local SQLite spool and destination guard:** Buffers Carbon batches in a private `0600` SQLite store (`7 days` or `10 MiB` batch cap, `30-day` idle deduplication expiry with LRU row ceilings, and `auto_vacuum = INCREMENTAL` page reclamation on disk), blocks changing the host, port, prefix, or instance while exports remain queued until you run **Flush now** or **Discard pending exports**, and verifies TCP reachability via **Test connection** without writing metrics.
- **Strict privacy boundary:** Only token counts, cache percentages, API-equivalent USD estimates, and normalised `<prefix>.<instance>.usage.<provider>.<model>` labels leave the server. Prompts, responses, tool output, workspace names, and credentials are never stored in telemetry or sent over Carbon.

## How it works

Each session worker observes committed conversation usage ledgers and model-tool calls, sending cumulative counters to the Pi Roam server over an internal worker-only channel. The server resolves provider Thing IDs to vendor names, accumulates interval deltas in SQLite, and delivers plaintext Carbon lines over TCP on the configured schedule or when the owner clicks **Flush now**. Carbon plaintext TCP has no TLS or authentication, so point **Graphite host** only at a trusted local network or tunnel.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  subgraph Worker["Session worker"]
    Turns["`**Conversations**
Turns and compactions`"]
    Tools["`**Model tools**
Classify and images`"]
  end
  Admin["`**Owner settings**
Test · Flush · Discard`"]
  Spool["`**Pi Roam server**
Provider lookup · SQLite spool`"]
  Carbon["`**Graphite Carbon**
Plaintext TCP :2003`"]
  Turns --> Spool
  Tools --> Spool
  Admin --> Spool
  Spool -->|"Interval sums"| Carbon
```

## Metric schema

Metrics are emitted under `<prefix>.<instance>.usage.<provider>.<model>` (default prefix `piroam`, port `2003`, interval `15` minutes). Segments are normalised to lower-case `[a-z0-9_-]`.

| Suffix | Aggregation | Description |
| --- | --- | --- |
| `tokens.input` | `sum` | Uncached input tokens |
| `tokens.output` | `sum` | Output tokens (including reasoning tokens when included by the provider) |
| `tokens.cache_read` | `sum` | Input tokens served from prompt cache |
| `tokens.cache_write` | `sum` | Input tokens written to prompt cache |
| `tokens.reasoning` | `sum` | Reported reasoning token subset (do not add to `tokens.output` again) |
| `tokens.total` | `sum` | Normalised total tokens for the interval |
| `tokens.prompt` | `sum` | `input + cache_read + cache_write`, emitted only when cache coverage is complete |
| `cache.hit_percent` | `average` (gauge) | `100 * cache_read / tokens.prompt` when `tokens.prompt > 0` |
| `cache.write_percent` | `average` (gauge) | `100 * cache_write / tokens.prompt` when `tokens.prompt > 0` |
| `cost.estimated_usd` | `sum` | Catalogue API-equivalent USD estimate (not a subscription invoice; omitted when unknown) |

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.telemetry
```
