# Changelog

## [0.2.0] - 2026-12-23

- Fixed server-side `ModelProvider` discovery and authorization to run under the authenticated owner's `Ctx` (`RolePlaces`, `ThingsList`, `ModelProvider.contract`) so configured providers such as GitHub Copilot, Anthropic, OpenAI/Codex, Radius, OpenRouter, OpenCode Go, and xAI resolve reliably.
- Expanded Pi Roam provider matching to include **OpenAI** (`Sign in with ChatGPT` OAuth), **GitHub Copilot** API-key PATs, custom **Radius** gateway origins, **DeepSeek**, **Moonshot AI**, and **Moonshot AI CN**, rendering native Pi Roam `ProviderMark` icons per account.
- Moved the sidebar meter from the scrolling rail body into a fixed bottom dock (`[data-rcarmo-rail-dock]`, `order: 10`) immediately above `[data-coding-rail-foot]`, leaving `order: 20` below it for system/CPU meters.
- Added a compact circular pace-ring icon gauge (`[data-allowances-compact]`) with tooltip when the desktop sidebar is collapsed.
- Hid the sidebar dock and pacing legend whenever no supported provider is connected, and wired live active-chat model/provider tracking across session conversations, focused subagent tabs, and the New Session composer.

## [0.1.0] - 2026-12-23

- Initial release porting Kintsugi and PiClaw subscription window, linear pacing, exhaustion ETA, and prepaid credit balance meters to Pi Roam (#30).
