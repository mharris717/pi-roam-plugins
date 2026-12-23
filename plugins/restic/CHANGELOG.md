# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.restic` (`Restic`): connect an encrypted Restic repository, with its password and storage credentials kept in Pi's vault.
- Browse snapshots and their folders, and compare two snapshots.
- Check snapshots against a retention policy as a dry run, with a warning for groups without a recent snapshot.
- Run restore drills of random files or one folder, with every file checked and a content fingerprint for drills that pass.
- Agent tools to read a repository and run drills.
