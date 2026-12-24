# Changelog

## [0.1.1] - 2026-12-24

- Fixed private answers reaching other chats: when someone answers a question or approves something in Pi Roam, or a subagent or another session's agent reports back, what the agent says next goes only to the chat that work was for. This holds after long runs and stopped runs too. If that chat can't be told, no chat gets the answer.
- Fixed a question the agent asks sometimes arriving without its words, only as "waiting for someone's answer in Pi Roam", or with an older question's words.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.telegram` (`Telegram`): a **Telegram bot** thing that bridges private chats, groups, and forum topics to Pi Roam sessions by long polling.
- Added an allowlist of Telegram user and group ids that is closed by default, with the people refused lately one press away from being allowed.
- Added photos and files in both directions, answers formatted for Telegram, and the `/id` and `/stop` commands.
- Added live drafts of the answer with a **Stop** button in private chats, the agent's questions in the chat, albums as one message, and quoted replies.
- Added answers that go only to the chat that asked when a session is linked to several, tables drawn in fixed-width text, and a word to the chat when an answer was cut off or came out empty.
- The bot's token is kept in Pi's vault.
