# Restic

Runs your encrypted [Restic](https://restic.net) backups on any machine Pi can reach, and proves that they restore. Add a **Restic repository** from **+ New** in any workspace, connect it in its settings, and open it to back up, browse and compare snapshots, restore files, clean up old snapshots, and run restore drills.

[![A backup under way on a repository's page, with its progress, time left and Cancel, above the snapshots made so far](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/restic-progress.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/restic-progress.png)

## Connect a repository

The machine needs Restic 0.17 or newer on its `PATH`. It can be Pi's own device or a Mac or Linux machine added to Pi, such as an SSH host. In the repository's settings, enter:

- **Machine:** Restic runs there, as the user Pi uses on it. What you back up and restore is there too.
- **Location:** an absolute folder path on the machine, or a `rest:`, `s3:`, `sftp:`, `b2:`, `azure:`, `gs:`, `swift:` or `rclone:` location.
- **Repository password:** kept in Pi's vault with the storage credentials. Neither is shown again, and agents can't read them. Keep your own copy: nobody can read the backups without it.
- **Create it:** makes a new repository when there is none at the location.
- **Storage credentials:** one `NAME=value` per line, such as `AWS_ACCESS_KEY_ID`. Only the variables Restic's storage backends read are accepted.

**Connect** opens the repository first and saves only a connection that works. When storage can't be reached, Pi says why after about 20 seconds; a backup keeps trying for longer, as Restic does. Restic gets the password and credentials through its environment, never on its command line, and they are removed from what it reports.

## Back up

Under **What to back up**, list the folders and files, what to leave out, and tags for new snapshots. **Back up now** starts a backup and shows its progress. A backup that couldn't read every file is marked **Incomplete** and names the files.

Under **Schedule**, set when Pi backs up, checks and cleans up: every hour, day or week, in the time zone of Pi's server. A run missed while Pi was off starts once it is back. Moving to another repository or machine turns the schedule off, so nothing runs on it unasked.

One run at a time works on a repository. A run has no time limit, since a first backup can take days; any run can be cancelled. **Activity** lists the last 100 runs with who or what started them, and what came of them.

## Browse, compare and restore

**Snapshots** lists the newest first, with a filter for host, path or tag. Select a time to open that snapshot's folders. **Compare** shows the files added, removed and changed between two snapshots. Lists show up to 2,000 rows and say when there are more.

Select a file, or **Restore this folder…**, and name a folder on the machine to restore to. Files already there are left alone unless you choose otherwise. Restic verifies what it wrote.

## Clean up old snapshots

Set what to keep under **Retention policy**. **Check now** reports, for each host and path, how many snapshots the policy would keep and which are due for removal, and marks a group **Stale** when its newest snapshot is older than the limit you set. It removes nothing.

**Clean up…** then removes the snapshots in that report and the data only they used, after you confirm. This can't be undone. If the policy or the snapshots changed since the report, Pi removes nothing and asks you to check again. It isn't offered when the policy would leave a group with no snapshot.

## Check a repository, and prove that it restores

**Verify** has two tests:

- **A check** looks for missing or damaged parts. It can read back a share of the stored data too, which finds more and takes longer.
- **A restore drill** restores a number of random files, or one folder, to a private temporary folder on the machine, then deletes them. It passes only when Restic verifies the data and every file the snapshot lists is there in its full size. It checks file contents, not owners or extended attributes.

A drill that passes carries a fingerprint, a SHA-256 over every file's hash and path: two drills of the same files give the same one. A drill that fails names the files that didn't come back. **Not run** means nothing was learned: the files exceeded the limit, the path held none, or the disk was too full.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Pi["`**Pi Roam**
Schedule · vault · history`"]
  subgraph Machine["Your machine"]
    Restic["`**Restic**
Backup · restore · check`"]
    Files["Your files"]
    Drill["`**Restore drill**
Temporary folder`"]
  end
  Repo["`**Repository**
Encrypted snapshots`"]
  Pi --> Restic
  Files --> Restic
  Restic --> Repo
  Repo --> Drill
```

## Who can do what

| Permission | From | Allows |
| --- | --- | --- |
| **Read** | Viewer | See the snapshots, the settings and past runs |
| **Run** | Participant | Back up, check, run a drill, cancel |
| **Restore** | Editor; agents only as Admin | Restore files to the machine |
| **Edit** | Editor, people only | Connect, change settings and schedules, clean up, remove stale locks |

Connecting, choosing what to back up and restoring also need **Use** on the machine, since Restic works there with that user's files.

## Locks

Backups, checks, cleanups, restores and drills lock the repository the way Restic does, and wait up to five minutes for another program's lock. Looking at snapshots takes no lock. A restore or drill from a repository that can't be written to goes on without one.

If Pi or a machine stops in the middle of a run, the run is marked **Interrupted**, and Pi clears its temporary files and stale locks once it is back. **Remove stale locks** in the settings does the same for locks another program left. Restic keeps the locks of programs that still run.

## Ask an agent

Agents in the workspace can list snapshots and folders, compare snapshots, check retention, back up, check, run a drill, cancel a run and read past runs. Restoring needs Admin, which an agent has to ask you for, even for a repository made in its own session. They can't connect a repository, change its settings, remove a snapshot or see its password.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.restic
```
