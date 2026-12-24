# Changelog

## [0.1.1] - 2026-12-24

- What the agent did with a tool reads as a short line in the session, such as **Ran Proxmox workflow vm.restart**, in place of the tool's full name and an id.
- While a tool runs or waits for your approval, its line says so (**Running Proxmox workflow**), not that it is done.

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.proxmox` (`Proxmox`): live Proxmox VE cluster dashboard with nodes, virtual machines, containers, storage and recent tasks.
- Added CPU, memory, network and disk charts for nodes and guests over an hour, a day or a week.
- Added QEMU and LXC power controls, snapshots and backups, with confirmation for anything that interrupts a guest or loses data.
- Added agent tools for finding and running named workflows, guest commands included, and a raw request for the rest of the Proxmox API. Reads are free; each change waits for the approval of a person who may operate the cluster.
- Added API token storage in Pi's vault, SHA-256 certificate pinning for self-signed servers, and a connection test that shows what the token may do.
