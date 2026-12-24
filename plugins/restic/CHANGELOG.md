# Changelog

## [0.1.1] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Started a backup**, in place of the tool's full name and an id.
- While a tool runs or waits for your approval, its line says so (**Starting a restore**), not that it is done.

## [0.1.0] - 2026-12-24

- Initial release of `rcarmo.restic` (`Restic`): connect or create an encrypted Restic repository on any Mac or Linux machine in Pi, with its password and storage credentials kept in Pi's vault.
- Back up chosen folders, by hand or on a schedule, with live progress, cancel, and a history of runs.
- Browse snapshots and their folders, compare two snapshots, and restore a file or a folder.
- Check snapshots against a retention policy as a dry run, with a warning for groups without a recent snapshot, then clean up after a confirmation.
- Check a repository for damage, and run restore drills of random files or one folder, with every file checked and a content fingerprint for drills that pass.
- Separate Read, Run, Restore and Edit permissions; agent tools for everything but settings and cleanup.
