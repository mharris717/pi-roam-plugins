# Autoresearch

Hypothesis-driven benchmark loops for Pi Roam. An agent tries one idea at a time in a git worktree of its own, measures it with your benchmark, keeps what improves the number, and reverts the rest, while you watch the chart.

[![Autoresearch experiment page](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/autoresearch-experiment.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/autoresearch-experiment.png)

## Features

- **Your checkout stays as it is:** Each experiment works on a branch `autoresearch/<name>` in its own worktree below `.autoresearch/`, which Git is told to ignore locally. The plugin merges and pushes nothing, and tells the agent to leave the merge to you unless you ask for it.
- **Keeps going by itself:** When the agent's turn ends with trials left, the plugin tells it to go on. After two such reminders without a new trial, the page says **Waiting** and leaves the agent alone.
- **Works with Goals:** While the session has a goal from [Goals](https://rcarmo.github.io/pi-roam-plugins/plugins/goals/) that isn't complete or stopped, the plugin sends no reminders. The goal's own turns go on with the experiment, so its limits, **Pause**, and **Stop** hold for the trials too. Once such a turn ends the goal, the experiment waits for **Resume**. While the goal itself waits, **Resume** on the experiment gives the agent a single turn.
- **Measured keep or revert:** What looks like a gain is measured again, with the best measured again in between. The trial is kept only when it wins by the minimum you set and by more than twice the drift between measurements of the same code, in this trial and typically in earlier ones, and the optional checks pass. Each kept trial is one commit; a revert returns the worktree to the best commit.
- **No winning by cheating:** A trial can't change the files that the benchmark and check commands name, nor any others you protect, and a scope can limit it to certain files. Guards keep other metrics, such as memory, from getting worse in return.
- **Simpler code counts:** A cleanup that the agent marks as simpler is kept when it is as good as the best within the noise.
- **Advice when stuck:** The agent hears when a gain lost in the noise deserves one more try, when it repeats an idea that didn't work, and when several trials in a row brought nothing.
- **Live experiment page:** A scorecard, the metric by trial, and a lab notebook with every hypothesis, value, outcome, and note update while the agent works.
- **You have the last word:** **Stop** on the page ends the trial under way and the agent's turn, and an agent can't resume an experiment that a person stopped. **Resume** tells the agent to go on. Read access shows everything and changes nothing; only agents record trials.
- **Bounded runs:** Every command has a time limit, an experiment has a trial limit (25 by default, 200 at most), and one trial runs at a time so that benchmarks don't disturb each other.

## How it works

The agent starts an experiment with an objective, a benchmark command, and a primary metric. The plugin makes the worktree from the last commit, measures the baseline, and records it. The agent then edits files in the worktree and records a run for each idea.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Idea["`**Agent**
Hypothesis and edit`"]
  Bench["`**Worktree**
Benchmark and checks`"]
  Gate["`**Keep rule**
Better than the best?`"]
  Keep["`**Kept**
Commit on the branch`"]
  Revert["`**Reverted**
Back to the best`"]
  Idea --> Bench
  Bench --> Gate
  Gate -->|"Yes"| Keep
  Gate -->|"No"| Revert
```

## Start an experiment

Ask in a session that works in a Git repository with at least one commit, for example: "Use autoresearch to make the tokenizer faster. Run `node bench.js`, and keep only what passes `node check.js`."

The benchmark prints its metrics, one on a line:

```text
METRIC tokenize_ms=4.7
METRIC tokens=14700
```

An experiment can also set:

| Setting | Meaning |
| --- | --- |
| `samples` | Runs per measurement; their median counts. Take 3 or more for timings, and about 15 to find gains of a few percent on a fairly steady benchmark (default 1) |
| `confirm` | Whether what looks like a gain is measured again beside the best (default yes). Turn it off only for a number that never varies, such as a file size |
| `minImprovement` | Percent by which a trial must beat the best (default 0) |
| `guards` | Other printed metrics, each with the percent it may worsen from the baseline |
| `scope` | The only files and folders that trials may change. Name the script that the benchmark runs when that is what you tune |
| `protect` | Files and folders that trials must not change, besides those the commands name |
| `include` | Uncommitted files to start with, such as a new benchmark script. In a folder, ignored files are left out |
| `maxTrials`, `timeoutSeconds` | The bounds of the loop and of each command |

A benchmark that prints nothing can use the built-in `seconds` metric, the command's wall time. Metrics besides the primary one are kept in the notebook. When the loop is done, review the branch `autoresearch/<name>` and merge it yourself.

The benchmark and the checks run with the session's own access to the machine, as its `bash` tool does. Where that tool is switched off, Autoresearch runs nothing.

## Agent tools

| Tool | What it does |
| --- | --- |
| `start` | Makes the branch and worktree, measures the baseline, and creates the experiment |
| `set-limits` | Changes `scope` and `protect` before the first trial is recorded |
| `record-run` | Benchmarks the current change, then keeps or reverts it |
| `note` | Writes what a trial taught into the notebook |
| `status` | Reads the setup, the best value, and recent trials |
| `stop` | Ends the loop with a summary and removes the worktree; the branch stays |
| `resume` | Goes on from the best trial, unless a person stopped it |

## Limitations

- Trials of one experiment run one after another. Comparing several candidates in parallel is left for a later version.
- The benchmark script is protected, but not what it loads: name shared helpers and test data in `protect`.
- A trial that looks like a gain takes three times the benchmark's time, because the best is measured again too.
- On a noisy benchmark, a change that does nothing can still be kept now and then, mostly in the first trials, before the usual drift is known. `minImprovement` and more `samples` make that rarer.
- The keep rule is careful: a real gain not much larger than the noise is reverted. More `samples` make smaller gains visible: in one test, gains of 3 to 5% were turned down with 5 runs and kept with 15. When a gain is turned down twice, the agent hears how large a gain its runs can mostly show.
- Deleting an experiment removes its page and log, but leaves its worktree and branch. Let the agent stop it first.
- The plugin reminds only the conversation that runs the trials. An experiment that a subagent started isn't kept going.
- Splitting the kept commits into separate branches is left for a later version.
- The chart has a linear axis, so small gains after a very large one lie close together. Trials far from the baseline and the kept ones are drawn at the edge with an arrow. The notebook has the exact values.

## Acknowledgements

The loop follows [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch) by davebcn87 and [autoresearch](https://github.com/karpathy/autoresearch) by Andrej Karpathy. Protected benchmarks, guards, and advice when stuck were inspired by [@tduyng/pi-autoresearch](https://www.npmjs.com/package/@tduyng/pi-autoresearch). No code was copied.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.autoresearch
```
