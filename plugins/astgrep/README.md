# AST-Grep

Lets agents search, check, and rewrite code by its syntax instead of its text, with [ast-grep](https://ast-grep.github.io/) on the machine and in the folder their session works on.

## Features

- **Search by structure:** `search` finds every place a code pattern matches, whatever its formatting. `$NAME` stands for one piece of code and `$$$NAME` for any number, so `useState($INITIAL)` finds every call and answers what each one was given, with the lines around it on request. A search that finds nothing says what to try next.
- **Checks against rules:** `scan` runs ast-grep lint rules given as YAML text, from a rule file, or from the project's own `sgconfig.yml`, and answers findings with their severity, message, and proposed fix.
- **Rewrites that preview first:** `rewrite` shows each replacement before and after without touching a file. Only an explicit `dryRun: false` writes, and never when ast-grep warned about the pattern or the rules, when the code no longer matches the preview's count, or when the new code uses a `$NAME` the pattern doesn't capture (ast-grep would silently drop it). A pattern written as a regular expression is refused with the reason instead of finding nothing.
- **Patterns tried on sample code:** `inspect` shows the syntax tree of a snippet, how a pattern is read, and what the pattern or a rule matches there, so agents can fix a pattern instead of guessing.
- **Bounded answers:** Every match is counted, but an answer shows at most 100 matches unless asked for more (up to 500), with long code cut and `truncated` set. More than 50,000 matches is refused with a request to narrow the search.
- **Switches at every level:** Each of the four tools can be turned off in **Settings -> Agent tools -> AST-Grep** for the whole Pi, a workspace, or a project.

## Requirements

Install ast-grep 0.30 or newer on every machine whose code agents should work on; the plugin does not bundle it. Until it is there, the tools answer with how to install it, and they work as soon as it is, without a restart.

```sh
npm install --global @ast-grep/cli
```

Homebrew (`brew install ast-grep`) and Cargo (`cargo install ast-grep --locked`) work too. Either command name is fine: `ast-grep` or `sg`. When neither is on the `PATH`, the plugin also looks where a login shell finds `ast-grep` and in the folders these installers use.

## Tools

Agents call these from code mode, in the namespace `rcarmo__astgrep__code` (so `search` is `rcarmo__astgrep__code__search`).

| Tool | Needs | Answers |
| --- | --- | --- |
| `search` | `pattern`, `language` | Matches with their place, code, and captures |
| `scan` | `rules`, `ruleFile`, or a project `sgconfig.yml` | Findings, and a count per rule |
| `rewrite` | `pattern`, `language`, and `rewrite`, or rules with a `fix` | Each edit before and after, and the number of changes |
| `inspect` | `code`, `language`, and optionally `pattern` or `rules` | The syntax tree, and what matches in it |

`search`, `scan`, and `rewrite` also take `paths`, `globs`, and `limit`. Pass a preview's `changes` as `expect` when applying a rewrite, and nothing is written if the number has changed since.

- `ts` reads `.ts` files and `tsx` reads `.tsx` files, so a TypeScript project with React needs one call for each.
- Hidden files and files that git ignores are skipped.
- A match inside another match's replacement is left for the next run.
- Matching knows syntax, not types: run the project's own checks after a rewrite.
- ast-grep reads a project's `sgconfig.yml` for every command, and that file can name parser libraries. Current versions skip those libraries, but older ones load them, which runs the project's own code. Keep ast-grep up to date before working on code you don't trust.
- Writes are not undone by the plugin. Work in a git repository to review or revert them.

## How it works

The session's agent process runs ast-grep through the session's own machine connection, so remote machines work like the local one and agents reach only what they can already reach there.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Agent["`**Agent**
Code mode script`"]
  Switches["`**Settings**
Switch per tool`"]
  Worker["`**AST-Grep tools**
Search · Scan · Rewrite · Inspect`"]
  Machine["`**Session's machine**
ast-grep in the session's folder`"]
  Agent --> Worker
  Switches --> Worker
  Worker -->|"Runs"| Machine
  Machine -->|"Bounded matches"| Worker
```

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.astgrep
```
