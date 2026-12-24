# Changelog

## [0.1.1] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Searched the mail account**, in place of the tool's full name and an id.
- The descriptions of the `list` and `search` tools say that they find new and unread mail, so an agent with many tools finds them.
- While a tool runs or waits for your approval, its line says so (**Moving messages**), not that it is done.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.mail` (`Mail`): mailboxes that triage inbound email from `.eml` files, an IMAP folder or Microsoft 365, with statuses, notes, search and attachment extraction.
- Added a viewer for `.eml` files in the file pane: headers, attachments, and the message as text or in a sandboxed frame without scripts or remote pictures.
- Added a view of the mail account to search its folders, open messages, mark them read, flag them and move them.
- Added Microsoft 365 sign-in with a device code; tokens are kept in Pi's vault.
- Added an outbox of drafts that only a person can approve, reject or send, through SMTP, Microsoft 365 or a Resend-format HTTP API. Sending is off until an Admin allows it.
- Added agent tools to read, triage, search, fetch, flag, move, save attachments, create drafts and ask a person to send them.
