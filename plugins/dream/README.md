# Dream

Dream keeps a folder of Markdown notes in step with your work. By hand or once a night it reads what was said in recent sessions, distills what will still matter into the notes, and writes a journal entry. Agents in the same place can then search those notes and cite the exact lines.

## Features

- **Dream now:** Open the notes and press **Dream now** to consolidate the sessions of the last days (seven unless you change it). The page shows each phase as it runs, what was written or pruned, and which changes were left out. **Stop** ends a Dream before it changes a note. One that is writing already keeps what it wrote until you undo it.
- **Dream every night:** Turn this on in the notes' settings and pick a time on the server's clock. A night without new words in any session is skipped without asking a model. A server that was off at that time catches up within four hours.
- **Cited recall:** Agents get two tools, `rcarmo__dream__notes__query` and `rcarmo__dream__notes__get`. Each passage comes with its path, first and last line, and the revision of the file. If the file changed since, `get` refuses with `source_stale` instead of answering old or shifted text.
- **Sessions start informed:** Every session there starts with the notes' list, one line for each note, so its agent knows what it can look up before it asks you.
- **Undo:** Press **Undo** to take back what the last Dream changed. A note edited since stays as it is, and the page names it. The next Dream reads the same sessions again.
- **Your notes stay yours:** The Markdown is the only source. The search index is derived from it and can be rebuilt at any time. A note you save while a Dream runs is never overwritten, and the text a Dream replaces or prunes is kept in `.dream/backups` inside the folder (the last 14 Dreams).

## Set up

1. In a project or a group, choose **Dream notes** from the menu that adds things, and pick the folder. An empty folder is fine.
2. Pick a model for Dreams, or leave it to the one new sessions there start with. A Dream sends the notes and the sessions' text to that model.
3. Press **Dream now**, or turn on **Dream every night**.

People with **Read** see the status and search the notes. **Dream** is needed to run, stop and undo Dreams and to rebuild the index, and **Edit** to change the settings. Agents only ever read and search.

Whoever can read the notes reads what Dreams distilled into them, also from sessions they can't open themselves.

## What a Dream writes

- `MEMORY.md`: a list of every note with its first words. Sessions start with its first 8,000 characters. Dream rewrites only the part between its two markers, so anything you add around it stays.
- `journal/2026-01-31.md`: what happened, one section for each Dream of that day, on the server's clock. It says how many sessions were read, but not their names: a session without a title goes by its first message, and that may hold a password.
- Topic notes, such as `topics/deploys.md`: decisions, facts and preferences, merged into the notes that are there.

## How it works

A Dream goes through four phases: it reads the notes, reads what was said in sessions and what a schedule or a goal had their agents do, asks the model in a private session of its own, and writes the answer. That session's agent has no tools, so text in a session can't make it do anything but answer. It is archived once the model has answered. When the answer is missing or can't be read, it stays open until the next Dream, so you can see why.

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
What was said`"]
  subgraph Dream["Dream"]
    Read["`**Orient and signal**
Read notes and sessions`"]
    Model["`**Consolidate**
Ask the model`"]
    Write["`**Prune and index**
Check and write`"]
    Read --> Model --> Write
  end
  Notes["`**Markdown notes**
Agents search them`"]
  Sessions --> Read
  Write --> Notes
```

## Limits

- A nightly Dream runs as the person who turned it on and reads only sessions that person can read. Private and archived sessions are left out, and so are subagents' conversations.
- One Dream reads at most 240,000 characters of sessions and 40,000 of any one session, whose newest words it keeps. Sessions that don't fit are counted on the page, and the next Dream reads them first.
- The model sends every note it changes back whole, in one answer. With a small output limit that answer can be cut off: the Dream then fails and changes nothing, so pick a model that can write long answers.
- The model is told never to keep passwords, keys or other secrets, and only the model can tell what one is. Don't rely on that: what you say in a session that isn't Private can end up in the notes.
- Undo ends when the notes move to another folder: the backups stay in the old one.
- Notes are `.md` files up to 1 MB, at most 5,000 in a folder. Hidden files and links are ignored.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.dream
```
