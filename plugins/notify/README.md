# Notify

Phone, browser, and webhook alerts for Pi Roam sessions. A notification channel tells you when a run finishes, a run fails, or an agent is waiting for your answer, and gives agents a tool for sending you a message of their own.

[![A channel's settings in light and dark, with quiet hours](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/notify-settings.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/notify-settings.png)

## Features

- **Four services**: Pushover, ntfy (ntfy.sh or your own server), browser push (Web Push on desktop and mobile browsers, also while Pi Roam is closed), and webhooks that take a JSON `POST`.
- **Fan-out by place**: A channel covers every session in its workspace and below. Add several channels to send the same alert to more than one service, each with its own rules.
- **Priority routing**: Failures and sessions that need you are high priority, finished runs are normal, and agents choose their own. Each channel can take everything, normal and high, or high only.
- **Goals that wait for you**: With [Goals](https://rcarmo.github.io/pi-roam-plugins/plugins/goals/) on, a goal that is blocked or has used up a limit alerts you by name, as a session that needs you. The same goes for anything else in a session that another plugin marks as waiting for someone.
- **Quiet hours**: Hold notifications back between two times on your own clock, with an option to let high priority through. One summary when they end says what you missed, agents' own notifications included.
- **Reminders**: A session that still waits for an answer can remind you every 5 to 60 minutes, up to three times. Quiet hours put reminders off. Reminders about a question also stop when someone writes to the agent after it asked, in the session or from a linked Telegram chat; the ones about an approval go on until it is settled.
- **Skips short runs**: Finished runs say how long they took, and a channel can skip the ones under 30 seconds to 15 minutes.
- **Skips what you are looking at**: Nothing is sent about a session you have open and used in the last two minutes.
- **Agent notifications**: Agents call `rcarmo__notify__push__send` in Code Mode with a title, a message, and a priority. They learn whether it was sent or held back, and a channel takes at most 20 in 10 minutes.

## Setting up a channel

1. Open **Settings** for Pi or a workspace, add a **Notification channel**, and choose a service.
2. Finish the setup in the channel's settings:
   - **Pushover**: paste your application token and your user or group key.
   - **Browser push**: press **Add this device** in each browser you want to use. This needs an `https` address (or `localhost`), and on iPhone and iPad Pi Roam must be on the Home Screen.
   - **ntfy**: nothing more for a public topic, or add an access token for a protected one. Anyone who knows a public topic's name can read it, so choose one that is hard to guess.
   - **Webhook**: nothing more, or add a signing secret.

   The address of a topic or a webhook is fixed when you make the channel.
3. Press **Send a test notification**.

A webhook gets this body. `session` and `url` are left out when there is no session or the Pi has no public address, and `text` is there for Slack-compatible receivers.

```json
{
  "event": "completed",
  "title": "Tidy up the login page",
  "message": "The run finished after 4 min 12 s.",
  "priority": "normal",
  "session": "01a2a532-2255-77e9-9912-1317d8696523",
  "url": "https://pi.example.com/at/w/01a2a532-2255-77e9-9912-1317d8696523",
  "sentAt": "2026-12-23T22:15:00.000Z",
  "text": "Tidy up the login page: The run finished after 4 min 12 s."
}
```

`event` is `completed`, `failed`, `needs-you`, `nudge` (an agent's own), `summary` (after quiet hours), or `test`.

With a signing secret, each request has an `X-Notify-Signature: t=<unix seconds>,v1=<hex>` header. `v1` is the HMAC-SHA256 of `<t>.<body>` with your secret. Compare it with your own, and refuse a `t` that is too old.

The same settings on a phone:

[![A channel's settings on a phone](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/notify-phone.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/notify-phone.png)

## Privacy and security

- Pushover keys, ntfy access tokens, signing secrets, the Web Push private key, and each browser's subscription are kept in Pi's secrets. They are never shown again, and session workers and transcripts never get them.
- Notifications carry the session's name and what happened, never its transcript. When a goal or another thing in it waits for you, they carry its name too. An agent's own notification carries the text the agent wrote.
- A channel only speaks of sessions its owner can open. For browser push, that is checked for the person behind each device.
- Everyone who can edit a channel sees its whole address. For a public ntfy topic or a chat app's webhook, that address is all it takes to read or post there.
- Only people can make or change a channel. Agents can send through one.
- Device policy can restrict the addresses with `allow` and `deny` on `rcarmo.notify.push`. Pushover channels are judged by `https://api.pushover.net/1/messages.json`, webhooks and ntfy topics by their own address, and browser push by `https://fcm.googleapis.com/` and by each device's own push service, which for Chrome Beta, Dev, Canary and Chromium is `https://jmt17.google.com/`.

## How it works

The server follows the list of sessions and waits a moment after a run ends, so back-to-back runs give one notification. Each session's worker reports the questions and approvals that are still open. Failed deliveries are retried up to three times. Reminders start over when the server restarts: a question from before is not asked again.

```mermaid
---
config:
  flowchart:
    curve: step
    rankSpacing: 34
    nodeSpacing: 28
---
flowchart LR
  Sessions["`**Sessions**
Finished or failed`"]
  Requests["`**Open requests**
Needs you`"]
  Agents["`**Agents**
Send a message`"]
  subgraph Server["Pi Roam server"]
    Rules["`**Channel rules**
Triggers, priority, quiet hours`"]
    Secrets["`**Secrets**
Keys and devices`"]
    Send["`**Delivery**
Sign, encrypt, retry`"]
    Rules --> Send
    Secrets --> Send
  end
  Sessions & Requests & Agents --> Rules
  Send --> Pushover["`**Pushover**`"] & Ntfy["`**ntfy**`"] & Browsers["`**Browser push**`"] & Webhook["`**Webhook**`"]
```

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.notify
```
