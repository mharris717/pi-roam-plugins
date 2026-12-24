# Telegram

Bridges a Telegram bot to Pi Roam sessions, so the people you allow can talk to an agent from a private chat, a group, or a forum topic.

[![A Pi Roam session with messages from a Telegram chat and the agent's answers](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/telegram-session.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/telegram-session.png)

## Features

- **Chats and topics linked to sessions:** Each private chat, group, or forum topic goes to one session. Link a forum group **In a new topic** and the bot makes a topic named after the session.
- **Closed to strangers:** Only the Telegram user and group ids you allow are heard. Everyone else gets no answer and shows up under **Refused lately**, where you can allow them.
- **Answers with their files:** The agent's finished answers come back to the chat that asked, formatted for Telegram, with the images and files they link to and the images its tools made. Only files in the session's own folders and uploads are sent.
- **Watch it write, and stop it:** A private chat shows the answer as it is written, with Telegram's own **Stop** button. A group shows that the bot is typing.
- **Questions reach your phone:** When the agent asks people something, the question and its choices come to the chat, and you can answer there.
- **Photos and files to the agent:** A photo, file, or whole album sent to the bot is saved with the session's uploads, and its caption becomes the message. Reply to a message and the agent sees what you replied to.
- **Token kept in the vault:** The bot's token is stored as a Pi secret. It is never shown again, logged, or given to an agent.
- **Restarts lose nothing:** Messages sent while Pi Roam was down are picked up when it is back, for as long as Telegram keeps them (24 hours).

## Set it up

1. In Telegram, ask [@BotFather](https://t.me/BotFather) for a new bot and copy its token.
2. In Pi Roam, choose **New thing… → Telegram bot**, paste the token, and press **Connect**.
3. Write to the bot. You appear under **Refused lately**: press **Allow**, or type the id under **Allow a Telegram id**.
4. Write to it again. The chat appears under **Chats to link**: press **Link** and pick a session.

[![The Telegram bot's settings: its state, token, allowed people, refused people and linked chats](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/telegram-settings.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/telegram-settings.png)

In a group, Telegram only shows a bot the commands meant for it and the replies to its messages; a plain mention doesn't reach it. To have it read everything, make it a group admin, or turn off its privacy mode with @BotFather's `/setprivacy` and then remove it from the group and add it again. To make topics, it must be an admin who may manage them. Let it delete messages too, and it takes a new topic away again when linking it fails.

Allowing a group's id lets in everyone who can write in that group. Allow people's own ids instead to keep the others out.

Everyone in a linked group can read the answers sent there, allowed or not. Taking a person off the list doesn't hide the group from them: remove them from the group in Telegram, or unlink it. A bot that allows nobody sends nothing anywhere.

In a chat, `/id` says the ids of the chat and topic, and `/stop` stops what the agent is doing. Both are in the bot's command menu.

## Who can do what

Seeing a bot's settings takes the Editor role where the bot lives, and changing them takes Admin. Linking a chat also requires that you may send to that session. The bridge checks this again for every message, so a link stops working when the person who made it loses access.

## How it works

The Pi Roam server asks Telegram for new messages by long polling, so it needs no public address. An allowed message enters the linked session marked as coming from the plugin, under its writer's name. When the agent's run is over, its answer goes to the chat that asked. When several chats are linked to one session, the others don't see it. The answer to something written in Pi Roam goes to every linked chat, and so does the answer to what another plugin writes there, such as a scheduled prompt or a goal's next turn. When a request is settled in Pi Roam (a question answered, an email approved), or a subagent or another session's agent reports back, what the agent says next goes to the chat that work was for. If the bot can't tell which chat that was, for example because two chats gave one subagent work, it tells none, and the answer stays in Pi Roam.

A question the agent asks is sent to the chat once its run is over. Your reply reaches the agent as a message, and the question stays open in Pi Roam's Inbox until someone answers or closes it there. A question put to certain people, or a request for access, only says that it waits in Pi Roam.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Chat["`**Telegram**
Chats, groups and topics`"]
  Gate["`**Allowed ids**
Everyone else is dropped`"]
  Links["`**Linked chats**
One session each`"]
  Session["`**Pi Roam session**
Agent and its files`"]
  Chat -->|"Long poll"| Gate
  Gate --> Links
  Links --> Session
  Session -->|"Answers and files"| Chat
```

## Limits

- Bots can receive files up to 20 MB and send files up to 50 MB. Longer answers are split at 4,096 characters. Telegram has no tables in a message, so a table is drawn in fixed-width text.
- Messages arrive by long polling only: there is no webhook mode, and a bot with a webhook or another program reading it can't be used here.
- Voice messages, audio, and video reach the agent as files, not transcribed. Edited messages, reactions, and stickers are not passed on. The agent's thinking and tool calls stay in Pi Roam.
- `PI_ROAM_TELEGRAM_API` in the server's environment points the plugin at a [self-hosted Bot API server](https://github.com/tdlib/telegram-bot-api) instead of `https://api.telegram.org`. The token is sent there, so use only a server you trust.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.telegram
```
