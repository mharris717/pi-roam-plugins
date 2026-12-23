# Portainer

Watches and runs the Docker fleet behind a [Portainer](https://www.portainer.io/) server: a page with its Compose stacks, containers and live logs, and typed Code Mode workflows for agents, from listing containers to upgrades that put the old container back when the new one doesn't start.

[![Fleet page with its stacks and containers](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/portainer-fleet.png)](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/portainer-fleet.png)

## Features

- **Fleet page:** Shows one environment's stacks and containers with their state, health and published ports, read again every 10 seconds. Portainer servers with several environments get a picker.
- **Live logs:** **Logs** opens a container's last 200 lines under its row and follows them by asking for newer lines every two seconds. Scroll up to hold your place, or press **Following** to stop.
- **Live use:** An open row also shows what its container uses now: CPU, memory without the file cache, and network traffic, measured every five seconds.
- **Stack redeploys:** **Redeploy** pulls a Compose stack's images and deploys it again with the variables Portainer has, from its stored file or its Git repository, and waits for the outcome.
- **Rollback-safe upgrades:** **Upgrade** recreates a standalone container on its image's newest version with its settings, mounts, networks and fixed addresses. The old container stays, renamed and stopped, until the new one has run for five seconds or passed its health check; otherwise it comes back under its name.
- **45 agent workflows:** Typed tools for environments, stacks, containers, images, networks and volumes, each behind the permission it needs, plus a raw API request for Admins.
- **Key stays on the server:** The API key is kept encrypted by `pi.secrets`, goes only to the endpoint's own address, and is never sent to a page, a worker or an agent. Changing the address, or turning certificate checks off, forgets the key.

## Set up

1. In Portainer, open **My account → Access tokens** and add a token. The plugin can do whatever that Portainer user can, so a user limited to some environments limits the plugin too.
2. In Pi Roam, choose **+ New → Portainer** at the place that should have it, and enter the server's address. A bare host name means HTTPS on port 9443.
3. Open the endpoint's **Settings**, paste the token under **API key** and choose **Save**. The connection is tested at once.

Portainer's own certificate is self-signed. Install a trusted one, or tick **Allow a self-signed certificate** on a network you trust.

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

- **Environments:** `endpoint-list`, `endpoint-resolve`, `endpoint-inspect`, `endpoint-ping`, `endpoint-docker-info`, `endpoint-docker-version`, `endpoint-system-df`
- **Stacks:** `stack-list`, `stack-resolve`, `stack-file`, `stack-create-standalone`, `stack-update`, `stack-pull-and-update`, `stack-start`, `stack-stop`, `stack-delete`
- **Containers:** `container-list`, `container-resolve`, `container-inspect`, `container-compose`, `container-mounts`, `container-logs`, `container-stats`, `container-start`, `container-stop`, `container-restart`, `container-exec`, `container-upgrade`, `container-upgrade-many`, `container-delete`
- **Images:** `image-list`, `image-inspect`, `image-pull`, `image-update-check`, `image-delete`, `image-prune`
- **Networks:** `network-list`, `network-inspect`, `network-create`, `network-delete`
- **Volumes:** `volume-list`, `volume-inspect`, `volume-create`, `volume-delete`, `volume-prune`
- **Anything else:** `request`

## Limits

- Docker environments only, standalone or through a Portainer agent. Kubernetes and Azure environments are listed, not operated.
- Swarm stacks are listed and redeployed, not created, and calls don't choose a node behind an agent.
- `container-upgrade` refuses containers started with `--rm` and ones whose network other containers share. For a container in a Compose stack, redeploy the stack.
- `image-update-check` can't ask a registry that needs a sign-in; Portainer uses its stored credentials for pulls only.
- `container-exec` runs one command without a terminal or input.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.portainer
```
