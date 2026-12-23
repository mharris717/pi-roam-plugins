# Allowances

Owner-only subscription window, pacing, and prepaid credit meters for Pi Roam adapted from Kintsugi and PiClaw, with multi-account `ModelProvider` support across both a sidebar panel and a splittable session pane.

## Features

- **Seven provider quota and billing adapters:** Queries Anthropic (`api/oauth/usage`), OpenAI Codex (`chatgpt.com/backend-api/wham/usage`), GitHub Copilot (`copilot_internal/user` and `.ghe.com`), OpenCode Go (`opencode.ai/zen/go/v1/usage`), Radius (`radius.pi.dev/v1/billing`), xAI (`cli-chat-proxy.grok.com/v1/billing`), and OpenRouter (`openrouter.ai/api/v1/key`) strictly on the server without sending inference requests.
- **Multi-account Pi Roam discovery:** Lists every connected Pi Roam `ModelProvider` Thing by its user-assigned Thing name, automatically prioritising and expanding the active session's chosen provider account on session switch while leaving manual folds untouched across refreshes.
- **Linear pacing and exhaustion forecasts:** Displays conic-gradient ring gauges and two-tone linear pace bars comparing reported consumption against elapsed window time (`ahead of pace` vs `behind pace`), reset countdowns, and linear exhaustion estimates.
- **Sidebar section, split pane, and preferences:** Shows a compact panel at the top of the Coding sidebar (`Your preferences -> Allowances` checkbox or `Toggle sidebar allowances` in `Cmd+K` / `Ctrl+K`) and a full `Allowances` view in every session's `+` split-pane menu.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.allowances
```
