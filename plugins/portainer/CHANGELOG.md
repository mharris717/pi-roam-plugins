# Changelog

## [0.1.1] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Restarted container shop-web**, in place of the tool's full name and an id.
- A new endpoint is named **Portainer on host** in place of the bare host, with its port when the address has one.
- While a tool runs or waits for your approval, its line says so (**Restarting container**), not that it is done.
- A line names a stack or container by its name, never by its id.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.portainer` (`Portainer`): a Portainer endpoint with its API key kept by `pi.secrets`, a connection test, and permissions from See the fleet to raw API requests.
- Added the fleet page: stacks and containers of one environment with live logs, Compose files, and start, stop, restart, upgrade and redeploy, each asked first.
- Added 45 Code Mode workflows for environments, stacks, containers, images, networks and volumes, with rollback-safe container upgrades, and a raw `request` for Admins.
