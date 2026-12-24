# Proxmox

A live dashboard for a Proxmox VE cluster or single server, with metrics, power controls, snapshots and backups for virtual machines and containers, and agent workflows that wait for a person's approval before they change anything.

[![Proxmox cluster dashboard](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/proxmox-dashboard.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/proxmox-dashboard.png)

## Features

- **Cluster status at a glance:** Nodes with CPU, memory and disk load, quorum, storage usage, and recent Proxmox tasks with their logs. One reader per cluster polls every 10 seconds (3 while a task runs) and only while someone has the cluster open.
- **Metrics:** Open a node or guest for its CPU, memory, network and disk history over the last hour, day or week, read with the pointer or the arrow keys.
- **QEMU and LXC lifecycle controls:** Start, shut down, reboot, force stop, hard reset, pause and resume. Containers offer the subset Proxmox supports, and templates offer none. Anything that interrupts a guest asks for confirmation first.
- **Snapshots and backups:** List, take (with memory for a running virtual machine), roll back and delete snapshots. List a guest's backups and make a new one.
- **Real outcomes, not just "accepted":** Proxmox answers a change before it has happened. The plugin follows the task and reports the failure in Proxmox's own words when it doesn't work.
- **Safety-gated agent workflows:** Agents read freely, but every change parks the call until a person approves that exact change. Only people who may operate the cluster themselves are asked, and the server checks that again before it acts. **Settings -> Agents** can make a cluster read only for agents.
- **Guarded credentials:** The API token's secret is stored in Pi's vault and never returned to a page, a worker or an agent. Self-signed certificates are pinned by SHA-256 fingerprint and checked before the token is sent.

[![A guest's metrics, snapshots and backups](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/proxmox-guest.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/proxmox-guest.png)

## Connecting a cluster

1. In Proxmox, open **Datacenter -> Permissions -> API Tokens** and add a token. With **Privilege Separation** on, give the token its own permission on `/`: `PVEAuditor` to read, plus `PVEVMAdmin` to change guests. Creating disks and making backups also needs `PVEDatastoreUser` on the storage.
2. In Pi Roam, add a **Proxmox cluster** to a workspace and open it.
3. Enter the address (port `8006` unless you type another), the token ID (`user@realm!name`) and its secret.
4. If no public authority vouches for the certificate, compare its fingerprint with the one under the node's **System -> Certificates** and choose **Trust and connect**.

Changing the connection always asks for the secret again, so a stored token can't be pointed at another server.

A new token for the same server and certificate doesn't ask about the certificate again. **Test connection** in the same settings checks the saved connection and says what its token may do.

## Who may do what

| Permission | Given to | Allows |
| --- | --- | --- |
| Read | Viewers and above | Dashboard, metrics, snapshots, backups, task logs |
| Operate guests | Editors; agents, with approval | Power actions, snapshots, backups, and every agent workflow that changes something |
| Manage connection | Admins | Server, token, certificate, connection test, agent access |

What Proxmox allows the token is always the outer limit.

## Agent tools

Tools live in the `rcarmo__proxmox__cluster` namespace. An agent finds a workflow, reads its fields and runs it, so only the workflows it needs take up its context.

| Tool | Description |
| --- | --- |
| `discover` | How a cluster stands, and what its token may do |
| `capabilities` | The workflows, by category or search word |
| `workflow_help` | One workflow's fields, risks and advice |
| `workflow` | Run a named workflow |
| `request` | Call a Proxmox API path that no workflow covers |

| Category | Workflows |
| --- | --- |
| Cluster and nodes | `cluster.status`, `guest.list`, `node.list`, `node.inspect`, `node.log`, `node.reboot`\*, `node.shutdown`\* |
| Virtual machines (`vm.`) and containers (`lxc.`) | `status`, `inspect`, `ip`, `create`\*, `start`\*, `shutdown`\*, `restart`\*, `stop`\*, `migrate`\*, `clone`\*, `template.create`\*, `disk.resize`\*, `snapshot.list`, `snapshot.create`\*, `snapshot.rollback`\*, `snapshot.delete`\* |
| Virtual machines only | `vm.pause`\*, `vm.resume`\*, `vm.reset`\*, `vm.iso.attach`\*, `vm.iso.detach`\*, `vm.disk.detach`\*, `vm.disk.remove`\*, `vm.wait_state` |
| Guest agent | `vm.agent.exec`\*, `vm.agent.exec_status`, `vm.agent.osinfo`, `vm.agent.fsinfo`, `vm.agent.users` |
| Storage and backups | `storage.list`, `storage.inspect`, `storage.content.list`, `storage.create`\*, `storage.download_url`\*, `backup.list`, `backup.create`\*, `backup.restore`\* |
| Tasks | `task.list`, `task.status`, `task.wait` |
| Metrics | `metrics.node`, `metrics.vm`, `metrics.lxc`, `metrics.storage` |

\* Waits for a person's approval each time. `vm.stop` and `lxc.stop` shut down cleanly, and pull the plug only with `force`. The card names the guest and shows every field, including the full text of a guest command.

[![Approval of a command in a guest](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/proxmox-approval.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/proxmox-approval.png)

`request` follows the same rule: a `GET` runs at once unless it reads a guest's files or credentials, and everything else asks. Consoles, tunnels and changes to users, tokens and permissions are refused.

## How it works

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Page["`**Dashboard**
Status · Metrics · Actions`"]
  Agent["`**Agent tools**
Workflows · Request`"]
  Gate["`**Approval**
One person, one change`"]
  Server["`**Pi Roam server**
Shared reader · Vault token`"]
  Proxmox["`**Proxmox VE**
HTTPS API :8006`"]
  Page --> Server
  Agent -->|"Read"| Server
  Agent -->|"Change"| Gate
  Gate --> Server
  Server -->|"Pinned TLS"| Proxmox
```

An agent names a guest by its ID alone, and the plugin finds the node it runs on.

## Limits

- The dashboard doesn't restore backups, migrate, clone or reconfigure guests. Agents can, with approval. Consoles stay in Proxmox's own interface.
- Long answers to agents are cut off at 60,000 characters and say so.
- Guest commands need the QEMU guest agent running in the virtual machine. Proxmox has no equivalent for containers.
- A cluster is read through the one address you enter. If that node is down, enter another node's address.
- Pinning trusts one certificate. After Proxmox renews it, connect again and check the new fingerprint.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.proxmox
```
