# Changelog

## [0.1.1] - 2026-12-23

- Opened external API JSON validation schemas (`toOpenSchema`) so extra vendor fields returned by GitHub Copilot (`/copilot_internal/user` `login`, `endpoints`, `organization_login_list`, `snapshot_id`), Anthropic, OpenAI Codex, OpenRouter, Radius, xAI, OpenCode Go, DeepSeek, and Moonshot AI no longer trigger false `"unrecognized usage response"` errors.
- Scaled down the footer gauge `Popover` title and headline typography from oversized dialog headings (`heading-app-6`) to compact single-line `ui-secondary` (`500` weight) with compact `K`/`M` credit counts.

## [0.1.0] - 2026-12-23

- Renamed `rcarmo.allowances` to `rcarmo.subscriptions` (`Subscriptions`, #30).
- Resolved concrete `builtInKindOf(providerType).contract` objects over real UUIDv7 `WorkspaceId`s via one-shot `Watchable.watch` calls so GitHub Copilot, Anthropic, OpenAI/Codex, Radius, OpenRouter, OpenCode Go, xAI, DeepSeek, and Moonshot AI accounts resolve immediately without hanging.
- Added a permanent live conic-gradient pace-ring + `ProviderMark` gauge directly beside the **Inbox** icon in `[data-coding-rail-foot]` (visible in both expanded and collapsed sidebar states) with a rich hover/click `Popover` matching Pi Roam's native Context and Cache detail figures.
- Docked the frameless divider-only **Subscriptions** pane at the bottom of the Coding sidebar (`[data-rcarmo-rail-dock]`, `order: 10`), hidden automatically when no supported provider is connected, and wired live active-chat model/provider tracking across session conversations, focused subagent tabs, and the New Session composer.
