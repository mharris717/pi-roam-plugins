# Changelog

## [0.1.0]

- Add KeePass vaults over a keepass-mcp server or a local keepass-mcp program: search by folder, live TOTP codes, SSH and TLS key inspection, and per-field reveal, for people and agents.
- Create entries and Ed25519 SSH keys with generated secrets, and replace a password with its old value kept in history. An agent's replacement waits for the approval of a person who may write the vault.
- Check a vault for reused, weak, expired, and unprotected secrets.
