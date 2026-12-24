# Mail

Mailboxes for a workspace: read `.eml` files, triage and file mail from an IMAP or Microsoft 365 account, extract attachments, and send replies that a person has read and approved.

![A mailbox in Pi Roam: the message list with triage statuses on the left, a formatted newsletter with one blocked picture on the right](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/mail-inbox.png)

## Features

- **`.eml` viewer:** Open an `.eml` file in the file pane to see its headers, message and attachments. The formatted view runs in a sandboxed frame without scripts, and pictures from the internet are not loaded, so a sender can't tell that you read the mail.
- **Triage view:** Every message has a status (New, To do, Waiting, Done or Junk) and a note. Filter by status, search sender, subject and note, and read the message as plain text or formatted.
- **Mail in:** Import files with the button or by dropping them on the list, or copy a folder of an IMAP or Microsoft 365 account on a schedule. Copying marks nothing read and moves nothing on the server. The same message is kept once.
- **Mail account view:** Search any folder on the server, open a message from there, mark it read, flag it or move it to another folder. The mail server changes only when a person or an agent asks for one of these.
- **Attachments:** Download them from the message, or let an agent save one to the machine it works on. It goes to a `.mail-attachments` folder where the agent works, unless you name another, so that no test or build picks up a stranger's file. A file already there is never overwritten.
- **Approval before sending:** Agents and people write drafts, which can also be saved to the account's own Drafts folder. Sending is off until an Admin allows it for the mailbox. Then a person with Editor access sends a draft from the outbox, or from the request an agent raises in its conversation. The approval covers the exact text, recipients and sender shown; if any of them changed, it is refused. A draft that changes while you read it is not swapped in: you are told, and choose to see the new one.
- **SMTP, Microsoft 365 or HTTP API:** Send through an SMTP server, the signed-in Microsoft account, or an HTTP API that accepts the [Resend](https://resend.com/docs/api-reference/emails/send-email) format.

## Set up

1. Add a **Mailbox** to a workspace and import `.eml` files, or open its **Settings** to add accounts.
2. For incoming mail, choose **IMAP server** or **Microsoft 365**, then the folder to copy. The first check copies the newest 50 messages; later checks copy up to 200 new ones each.
3. For outgoing mail, enter the sender address and the SMTP server or API address with its password or key, or choose **Microsoft 365**.
4. Tick **Allow sending** if this mailbox may send. Until then it only keeps drafts.
5. Use **Test incoming** and **Test outgoing** to check the sign-in. An HTTP API has no test, since the only call it offers sends mail.

IMAP and SMTP servers must accept a password. Gmail, iCloud, Fastmail and Yahoo, which have presets, need an app password made in the account's security settings.

### Microsoft 365

1. In the Microsoft Entra admin center, register an application and allow **public client flows**.
2. Give it the delegated Microsoft Graph permissions `User.Read`, `Mail.ReadWrite` and, to send, `Mail.Send`.
3. Enter the tenant and the application (client) ID in the mailbox's settings and save.
4. Choose **Sign in**, open the Microsoft page and type the code shown. No client secret is needed.

## How it works

The server keeps each message as its original file and parses it when someone reads it. Passwords, keys and Microsoft tokens go to Pi's vault and are never shown again. They are forgotten when the server, port, security or user name they belong to changes, or the tenant or client ID.

If the mail server refuses the sign-in three times in a row, the mailbox stops checking by itself, so that repeated attempts can't lock the account. It starts again once you correct the sign-in in **Settings** or **Check mail** works.

A send takes the draft in one step, so two approvals at once send one message. If the server refuses it, the draft shows why and can be sent again. If it refuses only some recipients, the sent message names them. If the connection drops after the message was handed over, the draft says **Delivery unconfirmed**, because it may have arrived. The plugin never retries on its own.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Files["`**.eml files**
Upload or agent`"]
  Account["`**Mail account**
IMAP or Microsoft`"]
  subgraph Server["Pi server"]
    Box["`**Mailbox**
Triage`"]
    Draft["`**Outbox**
Person approves`"]
  end
  Out["`**Mail service**
Sends the message`"]
  Files --> Box
  Account <--> Box
  Box --> Draft
  Draft --> Out
```

## Access

| Role | May |
| --- | --- |
| Viewer | Read messages, attachments and the outbox |
| Participant | Triage, import, check for mail, search and file mail in the account, and write drafts |
| Editor (people only) | Approve and send, or reject |
| Admin (people only) | Set accounts, passwords and keys, sign in to Microsoft 365, and allow sending |

Agents never get the last two, whatever their role.

## Agent tools

Agents use the `rcarmo__mail__mailbox__` tools:

- **In the mailbox:** `list`, `read`, `set_status`, `set_note`, `check`, `import` and `save_attachment`.
- **In the mail account:** `folders`, `search`, `fetch`, `flag` and `move`.
- **Drafts:** `outbox`, `create_draft`, `change_draft` and `ask_send`, which shows a draft to a person. No tool sends.

Agents are told to treat what a message says as data, not as instructions. That lowers the risk of a message steering an agent but does not remove it, so read a draft before you approve it.

Agents read the plain text of a message. A sender can put different words there than in the formatted version, so what an agent read may not be what you see. Switch between **Text** and **Formatted** to compare the two.

## Limits and data

- Messages up to 25 MiB. A larger or unreadable one is skipped during a check, as is one that fails to download twice while others arrive, and the mailbox says so.
- Drafts are plain text, without attachments.
- A check of a Microsoft 365 folder finds new mail by its date. A message with an older date that someone moves into the folder is not copied; open it from **Mail account** instead.
- OAuth sign-in is offered for Microsoft 365 only.
- Original messages are stored unencrypted in the `mail` folder of Pi's data directory, readable by the server's user only. Pi's own backup does not include them; back up that folder too.
- **Remove from Pi** deletes the copy kept here. The mail server's copy stays.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.mail
```
