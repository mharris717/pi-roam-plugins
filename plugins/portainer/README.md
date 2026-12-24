# Portainer

Watches and runs the Docker fleet behind a [Portainer](https://www.portainer.io/) server: a page with its Compose stacks, containers and live logs, and typed Code Mode workflows for agents, from listing containers to upgrades that put the old container back when the new one doesn't start.

[![Fleet page with its stacks and containers](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/portainer-fleet.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/portainer-fleet.png)

## Features

- **Fleet page:** Shows one environment's stacks and containers with their state, health and published ports, read again every 10 seconds. Portainer servers with several environments get a picker.
- **Live logs:** **Logs** opens a container's last 200 lines under its row and follows them by asking for newer lines every two seconds. Scroll up to hold your place, or press **Following** to stop.
- **Live use:** An open row also shows what its container uses now: CPU, memory without the file cache, and network traffic, measured every five seconds.
- **Stack redeploys:** **Redeploy** pulls a Compose stack's images and deploys it again with the variables Portainer has, from its stored file or its Git repository, and waits for the outcome.
- **Rollback-safe upgrades:** **Upgrade** recreates one container, outside a stack or from a Compose project Portainer doesn't manage, on its image's newest version with its settings, mounts, networks and fixed addresses. The old container stays, renamed and stopped, until the new one has run for five seconds. An image with a health check has to pass it, in the time the check allows itself and ten minutes at most. Otherwise the old container comes back under its name.
- **45 agent workflows:** Typed tools for environments, stacks, containers, images, networks and volumes, each behind the permission it needs, plus a raw API request for Admins.
- **Key stays on the server:** The API key is kept encrypted by `pi.secrets`, goes only to the endpoint's own address, and is never sent to a page, a worker or an agent. Changing the address, or turning certificate checks off, forgets the key.

## Set up

1. In Portainer, open **My account → Access tokens** and add a token. The plugin can do whatever that Portainer user can, so a user limited to some environments limits the plugin too.
2. In Pi Roam, choose **New thing… → Portainer** at the place that should have it, and enter the server's address. A bare host name means HTTPS on port 9443.
3. Open the endpoint's **Settings**, paste the token under **API key** and choose **Save**. The connection is tested at once.

An address that starts with `http://` sends the key unencrypted, so use it only on the same machine or a network you trust. Portainer's own certificate is self-signed. Install a trusted one, or tick **Allow a self-signed certificate** on a network you trust.

## How it works

The page and the agents' tools name a workflow and its parameters. The server facet checks both, reads the key for that one call and talks to Portainer's API, which passes Docker calls on to the environment.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  subgraph Callers["Pi Roam"]
    Page["`**Fleet page**
Stacks · Containers · Logs`"]
    Agent["`**Agents**
Code Mode workflows`"]
  end
  Server["`**Server facet**
Permissions · Rollback`"]
  Vault["`**pi.secrets**
Encrypted API key`"]
  Portainer["`**Portainer**
HTTPS API`"]
  Docker["`**Docker**
Environments`"]
  Page --> Server
  Agent --> Server
  Vault --> Server
  Server --> Portainer
  Portainer --> Docker
```

## Permissions

An endpoint made at a workspace is there for the places below it, as Pi Roam's sharing rules say.

| Permission | Role | Gives |
| --- | --- | --- |
| See the fleet | Viewer | Connection health, and lists of environments, stacks, containers, images, networks and volumes |
| Read logs and Compose files | Participant | Logs, Compose files, container, image, network and volume details |
| Operate containers and stacks | Editor | Start, stop, restart, run a command, upgrade, redeploy, create, delete and prune |
| Change the connection | Editor, people only | The address, certificate checks and the API key |
| Send raw API requests | Admin | Any Portainer API request with the endpoint's key |

A thing from a place above gives at most Participant below, so a session's agents can read an endpoint shared from above but not change the fleet. To let them operate it, make the endpoint in the session itself, give them Editor on it under **Share**, or approve the agent's own request for Admin.

Some things hold whatever the role:

- Deleting and pruning take `confirm: true`, which tells an agent to ask a person first.
- Portainer's own container can't be stopped, restarted, upgraded or deleted from here, since that would cut the connection doing it.
- Stack variables and container environment show by name, never by value. A Compose file is shown as Portainer stores it, so keep secrets in variables and not in the file. Logs and the output of commands are shown as they are.

## Agent workflows

Each tool takes `endpoint`, and `environment` (an id or a name) where the server has more than one Docker environment.

- **Environments:** `endpoint_list`, `endpoint_resolve`, `endpoint_inspect`, `endpoint_ping`, `endpoint_docker_info`, `endpoint_docker_version`, `endpoint_system_df`
- **Stacks:** `stack_list`, `stack_resolve`, `stack_file`, `stack_create_standalone`, `stack_update`, `stack_pull_and_update`, `stack_start`, `stack_stop`, `stack_delete`
- **Containers:** `container_list`, `container_resolve`, `container_inspect`, `container_compose`, `container_mounts`, `container_logs`, `container_stats`, `container_start`, `container_stop`, `container_restart`, `container_exec`, `container_upgrade`, `container_upgrade_many`, `container_delete`
- **Images:** `image_list`, `image_inspect`, `image_pull`, `image_update_check`, `image_delete`, `image_prune`
- **Networks:** `network_list`, `network_inspect`, `network_create`, `network_delete`
- **Volumes:** `volume_list`, `volume_inspect`, `volume_create`, `volume_delete`, `volume_prune`
- **Anything else:** `request`

## Limits

- Docker environments only, standalone or through a Portainer agent. Kubernetes and Azure environments are listed, not operated.
- Swarm stacks are listed and redeployed, not created, and calls don't choose a node behind an agent.
- `container_upgrade` refuses containers started with `--rm` and ones whose network other containers share. For a container in a Compose stack, redeploy the stack. A Swarm service's task is refused too, since Swarm would replace it.
- While an upgrade runs, this endpoint refuses other changes to that container and to its stack. It can't hold back `request`, a second endpoint for the same Portainer, or Portainer's own pages.
- An upgrade keeps a MAC address chosen on the container's first network, not one chosen on a second.
- `image_update_check` can't ask a registry that needs a sign-in; Portainer uses its stored credentials for pulls only.
- `container_exec` runs one command without a terminal or input. A command that outlasts its `timeout` keeps running in the container.
- If this Pi stops in the middle of an upgrade, the old container stays as `<name>-before-upgrade-<hex>`. Remove the new one, rename the old one back and start it.
- Tested with Portainer 2.45. Older versions may lack parts of the API.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.portainer
```
