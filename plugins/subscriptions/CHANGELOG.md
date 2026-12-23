# Changelog

## [0.1.2] - 2026-12-23

- Simplified plugin description and settings copy to focus directly on Pi Roam provider subscriptions and credit meters.

## [0.1.1] - 2026-12-23

- Opened external API JSON validation schemas (`toOpenSchema`) so extra vendor fields returned by GitHub Copilot (`/copilot_internal/user`), Anthropic, OpenAI Codex, OpenRouter, Radius, xAI, OpenCode Go, DeepSeek, and Moonshot AI validate cleanly.
- Scaled down the footer gauge `Popover` title and headline typography to compact single-line `ui-secondary` (`500` weight) with compact `K`/`M` credit counts.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.subscriptions` (`Subscriptions`, #30) with 11-provider quota and credit adapters, frameless bottom sidebar dock, permanent Inbox-side gauge with rich popover, and `SubscriptionsPane` session split.
