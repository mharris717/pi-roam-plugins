# Subscriptions

Provider subscription window, pacing, and prepaid credit meters for Pi Roam, with a frameless bottom sidebar pane, a permanent footer gauge with a rich popover, and a splittable session pane.

## Features

- **Matches Pi Roam model providers**: Discovers configured `ModelProvider` Things across Global and workspaces (using native Pi Roam `ProviderMark` icons) for **GitHub Copilot**, **Anthropic**, **OpenAI** (ChatGPT OAuth), **OpenAI Codex**, **OpenCode Go**, **Radius** (both Global Radius accounts and custom gateways), **xAI**, **OpenRouter**, **DeepSeek**, **Moonshot AI**, and **Moonshot AI CN**.
- **Follows the active chat model & provider**: Tracks the model and provider selected in the active conversation, focused subagent tab, or New Session composer, automatically promoting and expanding that provider's meter.
- **Permanent footer gauge with rich popover**: Places a live conic-gradient pace ring + `ProviderMark` beside the **Inbox** icon in the Coding sidebar footer (visible whether the sidebar is expanded or collapsed), opening a rich breakdown popover matching Pi Roam's native Context and Cache figures.
- **Frameless bottom sidebar pane & session split**: Docks a divider-only **Subscriptions** pane above the sidebar footer (leaving `order: 20` below it for CPU/host meters), stays hidden when no supported provider is connected, and exposes **Subscriptions** in every session's `+` pane menu and `Cmd+K` / `Ctrl+K`.

## Architecture

The server checks usage with each provider and sends the results to the owner's browser. API keys and OAuth tokens stay on the server. The browser uses the active model to decide which provider to show first.

```mermaid
---
config:
  flowchart:
    curve: step
    rankSpacing: 34
    nodeSpacing: 28
---
flowchart LR
  APIs["`**Provider APIs**
Usage and credits`"]
  Service["`**Pi Roam server**
Poll and cache usage`"]
  APIs <--> Service
  subgraph Client["Browser"]
    Tracker["`**Active model**
Select provider`"]
    Footer["`**Footer gauge**
Usage pace`"]
    Rail["`**Sidebar**
Account meters`"]
    Pane["`**Session pane**
Usage details`"]
    Tracker --> Footer & Rail & Pane
  end
  Service -->|"Owner only"| Tracker
```

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.subscriptions
```
