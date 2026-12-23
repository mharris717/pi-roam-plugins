# Restic

Shows what your encrypted [Restic](https://restic.net) backups hold, and proves that they restore. Add a **Restic repository** from **+ New** in any workspace, connect it in its settings, and open it to browse snapshots, compare two of them, check them against a retention policy, and run restore drills.

[![A repository's page: its snapshots with their host, paths and size, and the Compare, Retention and Restore drills sections](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/restic-snapshots.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/restic-snapshots.png)

The plugin only reads a repository. It never makes a backup, removes a snapshot, prunes, or takes a lock, so your existing backup jobs stay in charge.

## Connect a repository

The server needs Restic 0.17 or newer on its `PATH`. In the repository's settings, the Pi owner enters:

- **Location:** an absolute folder path on the server, or a `rest:`, `s3:`, `sftp:`, `b2:`, `azure:`, `gs:`, `swift:` or `rclone:` location.
- **Repository password:** kept in Pi's vault with the storage credentials. Neither is shown again, and agents can't read them.
- **Storage credentials:** one `NAME=value` per line, such as `AWS_ACCESS_KEY_ID`. Only the variables Restic's storage backends read are accepted.

**Connect** opens the repository first and saves only a connection that works. Restic runs as the server's own user, so only an owner can connect or disconnect. `sftp:` uses that user's SSH keys and `rclone:` its configured remotes.

## Browse and compare

**Snapshots** lists the newest first, with a filter for host, path or tag. Select a time to open that snapshot's folders. **Compare** shows the files added, removed and changed between two snapshots. Lists show up to 2,000 rows and say when there are more.

## Check retention

Set the keep rules your backups should follow under **Retention policy**. **Check now** reports, for each host and path, how many snapshots the policy would keep and which are due for removal, and marks a group **Stale** when its newest snapshot is older than the limit you set. It is a dry run: nothing is removed, and the policy is not applied.

## Run a restore drill

A drill restores real files and checks them. Choose a snapshot, then a number of random files or one folder, and a size limit. Anyone with **Drill** (Participants and above) can start one; one runs at a time for each repository.

A drill passes only when Restic verifies the restored data and every file the snapshot lists is present in its full size. The files go to a private temporary folder in Pi's data directory and are deleted when the drill ends. A drill checks file contents, not owners or extended attributes.

- **Passed** drills carry a fingerprint, a SHA-256 over every file's hash and path. Two drills of the same files give the same fingerprint.
- **Failed** drills name the files that didn't come back.
- **Not run** means nothing was learned: the files exceeded the limit, the path held none, or the disk was too full.

The last 30 drills are kept. Only those of the repository connected now are shown.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Repo["`**Repository**
Read only`"]
  subgraph Server["Pi Roam server"]
    List["List the files"]
    Restore["`**Restore**
Temporary folder`"]
    Check["`**Check**
Presence · size · hash`"]
  end
  Result["`**Drill result**
Outcome · fingerprint`"]
  Repo --> List
  List --> Restore
  Restore --> Check
  Check --> Result
```

## Ask an agent

Agents in the workspace can list snapshots and folders, compare snapshots, check retention, start a drill and read past drills. They can't connect a repository, change its policy or see its password.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.restic
```
