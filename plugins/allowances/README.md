# Allowances

Kintsugi and PiClaw subscription and prepaid credit allowance meters for Pi Roam, with a fixed bottom sidebar pane, a collapsed-sidebar ring gauge, and a splittable session pane.

## Features

- **Matches Pi Roam model providers**: Discovers configured `ModelProvider` Things across Global and workspaces (using native Pi Roam `ProviderMark` icons) for **GitHub Copilot**, **Anthropic**, **OpenAI** (ChatGPT OAuth), **OpenAI Codex**, **OpenCode Go**, **Radius** (both Global Radius accounts and custom gateways), **xAI**, **OpenRouter**, **DeepSeek**, **Moonshot AI**, and **Moonshot AI CN**.
- **Follows the active chat model & provider**: Tracks the model and provider selected in the active conversation, subagent tab, or New Session composer, automatically promoting and expanding that provider's meter.
- **Fixed bottom sidebar pane + collapsed gauge**: Docks above the Coding sidebar's bottom toolbar (outside the scrolling session tree, ordered above upcoming system/CPU meters), stays completely hidden when no supported provider is connected, and switches to a compact circular pace-ring icon gauge when the sidebar is collapsed.
- **Session split pane & owner-only security**: Open **Allowances** from any session's `+` pane menu or `Cmd+K` / `Ctrl+K`. Upstream checks are gated to Pi owners (`admitOwner`), cached with `Retry-After` backoff, and scrubbed via `redactedAnswer`.
