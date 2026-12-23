# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.astgrep` (`AST-Grep`): agents search code by structure, check it against ast-grep lint rules, and preview or apply rewrites on the machine and in the folder their session works on.
- Rewrites only preview unless called with `dryRun: false`, and refuse to write when the code no longer matches the preview (`expect`) or when captured code would be lost.
- Agents can try patterns and rules on sample code and see its syntax tree.
- Added a switch for each tool under **Settings -> Agent tools -> AST-Grep**.
