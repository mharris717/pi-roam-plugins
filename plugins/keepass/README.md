# KeePass

Looks up entries, live TOTP codes, and SSH key details in a KeePass `.kdbx` vault served by [keepass-mcp](https://github.com/rcarmo/keepass-mcp), for people in the browser and for agents as tools.

## Features

- **Entry lookup:** Searches titles, paths, user names, addresses, and tags, and opens an entry with its expiry, attachments, and custom field names.
- **Live TOTP codes:** Shows the current code with its countdown and fetches the next one as it changes. The seed is never part of the answer.
- **SSH and TLS key inspection:** Reads a stored key's algorithm, SHA256 fingerprint, public key, and certificate dates without answering the private key.
- **One secret at a time:** Passwords, notes, and custom fields stay hidden until someone allowed to asks for one by name. The page hides it again after 30 seconds.
- **Master password in Pi's vault:** The password is checked, then stored encrypted in `pi.secrets`. It never reaches a browser or a session worker again, and never follows a redirect.

## Setup

1. Run keepass-mcp next to Pi Roam, for example `keepass-mcp --kdbx vault.kdbx --http --port 8080 --read-only`. This plugin never writes to the vault, so `--read-only` loses nothing.
2. Turn the plugin on, then open **More to make** beside **New**, then choose **New thing** and **KeePass vault**.
3. Enter the server address (`http://127.0.0.1:8080/mcp`) and the master password, and choose **Connect**.

Plain `http` works only for the machine Pi Roam runs on. Any other address needs `https`, because the master password travels with every request.

## Who can do what

| Permission | People | Agents |
| --- | --- | --- |
| Look up entries and inspect keys | Viewer | Viewer |
| Get one-time codes | Participant | Participant |
| Reveal passwords, notes, and fields | Editor | Admin |
| Connect and disconnect | Editor | Never |

A session's own agents are Editors there, so they can look up entries and get codes but cannot reveal a stored secret until a person makes them Admin of the vault. A revealed value stays in that conversation.

## Agent tools

| Tool | Answers |
| --- | --- |
| `rcarmo__keepass__vault__search` | Up to 100 matching entries, without secret values |
| `rcarmo__keepass__vault__entry` | One entry, with the names of its fields and attachments |
| `rcarmo__keepass__vault__code` | The live TOTP code and the seconds it stays valid |
| `rcarmo__keepass__vault__inspect_key` | A key's public details |
| `rcarmo__keepass__vault__reveal` | One secret value, for an Admin only |

## How it works

The Pi Roam server holds the connection. For each lookup it reads the master password from `pi.secrets`, makes one MCP call to keepass-mcp, and passes on only the fields a lookup needs. keepass-mcp redacts protected fields but answers notes and unprotected fields in clear, so the plugin drops those values itself.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Page["`**Vault view**
Search · Codes · Reveal`"]
  Agent["`**Agent tools**
Search · Codes · Keys`"]
  Server["`**Pi Roam server**
Permissions · Redaction`"]
  Secrets["`**pi.secrets**
Master password`"]
  Keepass["`**keepass-mcp**
.kdbx file`"]
  Page --> Server
  Agent --> Server
  Secrets --> Server
  Server -->|"MCP over HTTP"| Keepass
```

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.keepass
```
