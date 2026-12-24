# Changelog

## [0.1.3] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Sent a notification**, in place of the tool's full name and an id.
- A new webhook channel is named **Webhook to host** in place of the bare host.
- While a tool runs or waits for your approval, its line says so (**Sending a notification**), not that it is done.
- A notification that the channel's settings held back reads **Held back a notification**.

## [0.1.2] - 2026-12-24

- Added alerts for goals, and other things in a session, that wait for someone: a goal that hit its token or time limit sent nothing before, and a blocked one was told as finished.

## [0.1.1] - 2026-12-24

- Fixed reminders about a question that was already answered with a message, from a Telegram chat or in the session: they stop once someone writes to the agent after it asked. A scheduled prompt or another plugin's message doesn't stop them. Approvals still remind until they are settled.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.notify` (`Notify`): notification channels (`rcarmo.notify.push`) that send Pushover, ntfy, Web Push, and webhook alerts when a session's run finishes or fails, or when an agent is waiting for an answer.
- Added per-channel triggers, a minimum priority, a shortest run, reminders while a session waits, quiet hours by time zone with a summary afterwards, and suppression for sessions the person is looking at.
- Added the `rcarmo__notify__push__send` Code Mode tool for agents' own notifications, limited to 20 in 10 minutes per channel.
- Added optional HMAC-SHA256 signatures for webhooks.
- Pushover keys, ntfy access tokens, signing secrets, VAPID private keys, and browser subscriptions are stored only in Pi's secrets; device policy can restrict where channels send.
