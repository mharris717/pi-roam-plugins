# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.telegram` (`Telegram`): a **Telegram bot** thing that bridges private chats, groups, and forum topics to Pi Roam sessions by long polling.
- Added an allowlist of Telegram user and group ids that is closed by default, with the people refused lately one press away from being allowed.
- Added photos and files in both directions, answers formatted for Telegram, and the `/id` and `/stop` commands.
- Added live drafts of the answer with a **Stop** button in private chats, the agent's questions in the chat, albums as one message, and quoted replies.
- The bot's token is kept in Pi's vault.
