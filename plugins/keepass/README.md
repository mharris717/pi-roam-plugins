# KeePass

Brings KeePass `.kdbx` vaults into Pi Roam through [keepass-mcp](https://github.com/rcarmo/keepass-mcp): entry lookup, live TOTP codes, key inspection, and generated secrets, for people in the browser and for agents as tools.

[![A connected KeePass vault with its folders and entries](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/keepass-entries.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/keepass-entries.png)

## Features

- **Entry lookup:** Searches titles, paths, user names, addresses, and tags, narrows to a folder, and opens an entry with its expiry, attachments, and custom field names.
- **Live TOTP codes:** Shows the current code with its countdown and fetches the next one as it changes. The seed is never part of the answer.
- **SSH and TLS key inspection:** Reads a stored key's algorithm, SHA256 fingerprint, public key, and certificate dates without answering the private key.
- **One secret at a time:** Passwords, notes, and custom fields stay hidden until someone allowed to asks for one by name. The page hides it again after 30 seconds.
- **Generated secrets:** Creates logins, tokens, and Ed25519 SSH keys, and replaces an entry's password with a generated one. keepass-mcp generates them, nothing answers the new value, and the old one stays in the entry's history.
- **Password check:** Lists entries whose secret is reused, weak, expired, expiring, overdue for rotation, or stored unprotected.
- **Vault state:** Shows whether the server answers, whether the vault is read-only, how many entries each top folder holds, and a link to keepass-mcp's own web page.
- **Master password in Pi's vault:** The password is checked, then stored encrypted in `pi.secrets`. It never reaches a browser or a session worker again, and never follows a redirect.

## Setup

1. Install [keepass-mcp](https://github.com/rcarmo/keepass-mcp) on the machine Pi Roam runs on, or run it as a server, for example `keepass-mcp --kdbx vault.kdbx --http --port 8080`. Add `--read-only` to rule out writes.
2. Turn the plugin on, then open **More to make** beside **New**, then choose **New thing** and **KeePass vault**.
3. Choose how the vault is reached, then **Make**:
   - **A keepass-mcp server:** its address (`http://127.0.0.1:8080/mcp`) and, if you want the link, its web page.
   - **A file on this device:** the full path of the `.kdbx` file, a key file if it has one, and the keepass-mcp program. Pi Roam starts the program for each call.
4. Enter the master password and choose **Connect**.

Plain `http` works only for the machine Pi Roam runs on. Any other address needs `https`, because the master password travels with every request. How a vault is reached can't be changed later: make another vault instead, so a saved password never goes anywhere new.

Making a vault that runs a program needs permission to use this device, and passes the device policy like any other command.

## Who can do what

| Permission | People | Agents |
| --- | --- | --- |
| Look up entries, inspect keys, read the naming guides | Viewer | Viewer |
| Get codes, reveal a secret, check passwords | Participant | Editor |
| Create entries and keys, replace a password | Editor | Editor, and each replacement waits for a person's yes |
| Connect and disconnect | Admin | Never |

A session's agents are Editors of vaults made in that session. For a vault above it, such as one in Global, they can look up entries but not get a code or read a secret, unless you make them Editors under **Share** in the vault's Settings. A secret an agent reveals stays in that conversation. Agents are never given the seed of a one-time code or a private key, but people can reveal both on the vault's page.

Anyone who takes part in a session is also a Participant of the vaults above it, even if they were invited to that one session only. **They can read the secrets of a vault in Global.** Keep a vault that they must not read in a workspace they don't reach.

A yes to an agent's replacement counts only from someone who may replace the password themselves: an Editor of the vault. Only an entry's password can be replaced, never another field, and never the passphrase of an entry that holds a key.

## Agent tools

Each name starts with `rcarmo__keepass__vault__`.

| Tool | Answers |
| --- | --- |
| `search` | Up to 100 matching entries, without secret values |
| `entry` | One entry, with the names of its fields and attachments |
| `inspect_key` | A key's public details |
| `code` | The live TOTP code and the seconds it stays valid |
| `reveal` | One secret value, but never a one-time code seed or a private key |
| `audit` | The entries whose secret needs attention, and why |
| `create` | Where the new entry is, never its secret |
| `create_key` | The new SSH key's public details |
| `rotate` | That the entry's password was replaced, once a person approved it |
| `help` | keepass-mcp's plan for a goal |
| `guide` | One of the `keepass://guidelines/*` guides to naming and notes |

## How it works

The Pi Roam server holds the connection. For each call it reads the master password from `pi.secrets`, makes one MCP call to keepass-mcp, and passes on only what the call needs. keepass-mcp redacts protected fields but answers notes and unprotected fields in clear, so the plugin drops those values itself. A local program gets the password in its environment, never as an argument, and nothing else of Pi Roam's environment but `PATH` and `HOME`.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Page["`**Vault view**
Search · Codes · Create`"]
  Agent["`**Agent tools**
Search · Codes · Rotate`"]
  Server["`**Pi Roam server**
Permissions · Redaction`"]
  Secrets["`**pi.secrets**
Master password`"]
  Keepass["`**keepass-mcp**
.kdbx file`"]
  Page --> Server
  Agent --> Server
  Secrets --> Server
  Server -->|"MCP over HTTP or stdio"| Keepass
```

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.keepass
```
