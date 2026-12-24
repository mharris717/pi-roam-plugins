// The Portainer workflows as data: each one's tick, parameters, and one-line description. The server facet checks and runs
// them, the worker facet offers each as a typed Code Mode tool, and the page calls the same names.

import {
	arr,
	bool,
	described,
	int,
	lit,
	map,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";

/** The ticks that give workflows, from the least to the most. */
export type WorkflowTick = "read" | "inspect" | "operate";

/** A workflow's parameters by name, which its agent tool takes beside the endpoint's id. */
type Fields = Parameters<typeof obj>[0];

function workflow<const F extends Fields>(tick: WorkflowTick, description: string, fields: F) {
	return { tick, description, fields, params: obj(fields) };
}

const Name = str({ min: 1, max: 255 });
const ImageRef = str({ min: 1, max: 512 });
const stopSeconds = opt(
	described(
		int({ min: 0, max: 600 }),
		"Seconds the container gets to stop before it is killed (default: its own, or 10).",
	),
);
const wait = opt(
	described(
		int({ min: 3, max: 1800 }),
		"Most seconds to wait for the new container to prove itself (default: what its health check allows, else 5).",
	),
);
const forceUpgrade = opt(described(bool(), "Recreate it even when its image is already the newest."));
const StringMap = map(str({ max: 4096 }));
const labels = opt(described(StringMap, "Labels to set, by name."));
const options = opt(described(StringMap, "Options of the driver, by name."));
const network = described(Name, "The network's name or id.");
const volume = described(Name, "The volume's name.");
const image = described(ImageRef, "An image name with its tag, such as nginx:1.29; latest when no tag is given.");

/** Which Portainer environment: its id or name; left out, the only Docker environment there is. */
const environment = opt(
	described(
		union([int({ min: 1 }), Name]),
		"The environment's id or name. Leave out when there is one Docker environment.",
	),
);
const container = described(Name, "The container's name, id, or the start of its id.");
const stack = described(union([int({ min: 1 }), Name]), "The stack's id or name.");
/** Destructive workflows take a literal `confirm: true`, so none runs from a call that only guessed its arguments. */
const confirm = described(lit(true), "Always true: a person agreed to exactly this.");
const StackEnv = arr(obj({ name: Name, value: str({ max: 32_768 }) }), { max: 500 });
const content = described(str({ min: 1, max: 262_144 }), "The whole Compose file as YAML text.");
const prune = opt(described(bool(), "Also remove containers of services the file no longer has."));
const allUnused = (what: string) => opt(described(bool(), what));

export const WORKFLOWS = {
	"endpoint.list": workflow("read", "Lists the Portainer environments with their status and container counts.", {}),
	"endpoint.resolve": workflow("read", "Finds one environment by id or name.", { environment }),
	"endpoint.inspect": workflow("read", "Reads one environment's summary and latest snapshot.", { environment }),
	"endpoint.ping": workflow("read", "Checks that an environment's Docker engine answers.", { environment }),
	"endpoint.docker-info": workflow("read", "Reads the Docker engine's host facts and warnings.", { environment }),
	"endpoint.docker-version": workflow("read", "Reads the Docker engine and API versions.", { environment }),
	"endpoint.system-df": workflow("read", "Reads Docker disk usage by images, containers, volumes and build cache.", {
		environment,
	}),

	"stack.list": workflow(
		"read",
		"Lists Portainer stacks, in one environment or in all of them when `environment` is left out.",
		{ environment },
	),
	"stack.resolve": workflow("read", "Finds one stack by id or name.", { environment, stack }),
	"stack.file": workflow(
		"inspect",
		"Reads a stack's Compose file and the names (never the values) of its variables.",
		{ environment, stack },
	),
	"stack.create-standalone": workflow(
		"operate",
		"Creates a standalone Compose stack from file content and waits for its deployment.",
		{
			environment,
			name: described(str({ min: 1, max: 200 }), "The new stack's name, in lower case."),
			content,
			env: opt(described(StackEnv, "The variables the file refers to.")),
		},
	),
	"stack.update": workflow(
		"operate",
		"Replaces a stack's Compose file and redeploys it; variables stay unless `env` replaces them all.",
		{
			environment,
			stack,
			content,
			env: opt(
				described(StackEnv, "Replaces every variable. Leave out to keep them, as their values can't be read."),
			),
			prune,
			pull: opt(described(bool(), "Pull the images again first.")),
		},
	),
	"stack.pull-and-update": workflow(
		"operate",
		"Redeploys a stack as it is, pulling its images again. Prefer this over container_upgrade for stack containers.",
		{ environment, stack, prune },
	),
	"stack.start": workflow("operate", "Starts a stopped stack.", { environment, stack }),
	"stack.stop": workflow("operate", "Stops a running stack.", { environment, stack }),
	"stack.delete": workflow(
		"operate",
		"Deletes a stack and its containers. Named volumes stay. Needs `confirm: true`, once a person agreed.",
		{ environment, stack, confirm },
	),

	"container.list": workflow(
		"read",
		"Lists an environment's containers; `unmanaged: true` keeps only those outside any Compose project.",
		{
			environment,
			unmanaged: opt(described(bool(), "Only containers outside any Compose project or Swarm service.")),
		},
	),
	"container.resolve": workflow("read", "Finds one container by id, id prefix or name.", { environment, container }),
	"container.inspect": workflow(
		"inspect",
		"Reads a container's configuration and state; environment variables show by name only.",
		{ environment, container },
	),
	"container.compose": workflow(
		"inspect",
		"Exports a container as a Compose service, its own variables named with their values left out.",
		{ environment, container },
	),
	"container.mounts": workflow("inspect", "Lists a container's mounts.", { environment, container }),
	"container.logs": workflow(
		"inspect",
		"Reads a container's log lines; pass the answer's `next` as `since` to read on from there.",
		{
			environment,
			container,
			tail: opt(described(int({ min: 1, max: 2000 }), "How many of the last lines (default 200).")),
			since: opt(
				described(
					str({ pattern: "^[0-9]{1,12}(\\.[0-9]{1,9})?$" }),
					"Only lines from this time on, in Unix seconds: an answer's `next`, as it came.",
				),
			),
		},
	),
	"container.stats": workflow(
		"read",
		"Measures a running container's CPU, memory, network and disk use once, over about a second.",
		{ environment, container },
	),
	"container.start": workflow("operate", "Starts a container.", { environment, container }),
	"container.stop": workflow("operate", "Stops a container.", { environment, container, timeout: stopSeconds }),
	"container.restart": workflow("operate", "Restarts a container.", { environment, container, timeout: stopSeconds }),
	"container.exec": workflow(
		"operate",
		"Runs one short, non-interactive command in a container (an argument list, no shell) and answers its output.",
		{
			environment,
			container,
			command: described(
				arr(str({ max: 32_768 }), { min: 1, max: 256 }),
				"The program and its arguments, one per item.",
			),
			user: opt(described(Name, "Run as this user (default: the container's own).")),
			workdir: opt(described(str({ min: 1, max: 4096 }), "The folder to run in.")),
			timeout: opt(
				described(int({ min: 1, max: 600 }), "Seconds to wait (default 60). The command runs on after that."),
			),
		},
	),
	"container.upgrade": workflow(
		"operate",
		"Pulls a standalone container's image and recreates the container, putting the old one back if the new one stops or its health check doesn't pass.",
		{
			environment,
			container,
			image: opt(described(ImageRef, "Another image to move to (default: the container's own name and tag).")),
			timeout: stopSeconds,
			wait,
			force: forceUpgrade,
			allowStack: opt(described(bool(), "Upgrade one container of a Compose project by itself.")),
		},
	),
	"container.upgrade-many": workflow(
		"operate",
		"Upgrades several standalone containers one after another, stopping at the first that could not be put back.",
		{
			environment,
			containers: described(arr(Name, { min: 1, max: 50 }), "Names or ids, in the order to upgrade them."),
			timeout: stopSeconds,
			wait,
			force: forceUpgrade,
		},
	),
	"container.delete": workflow(
		"operate",
		"Deletes a container; `force` also deletes a running one. Needs `confirm: true`, once a person agreed.",
		{ environment, container, force: opt(described(bool(), "Also delete it while it runs.")), confirm },
	),

	"image.list": workflow("read", "Lists an environment's images.", { environment }),
	"image.inspect": workflow("inspect", "Reads one image's facts.", { environment, image }),
	"image.pull": workflow("operate", "Pulls an image.", { environment, image }),
	"image.update-check": workflow(
		"inspect",
		"Compares a local image with its registry's current digest, pulling nothing.",
		{ environment, image },
	),
	"image.delete": workflow("operate", "Deletes an image. Needs `confirm: true`, once a person agreed.", {
		environment,
		image,
		force: opt(described(bool(), "Also when it has other tags or a stopped container uses it.")),
		confirm,
	}),
	"image.prune": workflow(
		"operate",
		"Deletes dangling images, or every unused one with `allUnused`. Needs `confirm: true`, once a person agreed.",
		{ environment, allUnused: allUnused("Every image no container uses, not only untagged ones."), confirm },
	),

	"network.list": workflow("read", "Lists an environment's networks.", { environment }),
	"network.inspect": workflow("inspect", "Reads one network and the containers on it.", {
		environment,
		network,
	}),
	"network.create": workflow("operate", "Creates a network.", {
		environment,
		name: described(Name, "The new one's name."),
		driver: opt(described(Name, "bridge by default.")),
		internal: opt(described(bool(), "Without a way out to other networks.")),
		attachable: opt(described(bool(), "Lets plain containers join a Swarm network.")),
		ipv6: opt(described(bool(), "Give addresses of IPv6 too.")),
		labels,
		options,
	}),
	"network.delete": workflow("operate", "Deletes a network. Needs `confirm: true`, once a person agreed.", {
		environment,
		network,
		confirm,
	}),

	"volume.list": workflow("read", "Lists an environment's volumes.", { environment }),
	"volume.inspect": workflow("inspect", "Reads one volume and the containers that use it.", {
		environment,
		volume,
	}),
	"volume.create": workflow("operate", "Creates a volume.", {
		environment,
		name: described(Name, "The new one's name."),
		driver: opt(described(Name, "local by default.")),
		labels,
		options,
	}),
	"volume.delete": workflow("operate", "Deletes a volume and its data. Needs `confirm: true`, once a person agreed.", {
		environment,
		volume,
		force: opt(described(bool(), "Also when its driver no longer finds it.")),
		confirm,
	}),
	"volume.prune": workflow(
		"operate",
		"Deletes unused anonymous volumes, or every unused one with `allUnused`. Needs `confirm: true`, once a person agreed.",
		{ environment, allUnused: allUnused("Named volumes too, with their data."), confirm },
	),
} as const;

export type WorkflowName = keyof typeof WORKFLOWS;
export type WorkflowParams<N extends WorkflowName> = Static<(typeof WORKFLOWS)[N]["params"]>;

export const WORKFLOW_NAMES = Object.keys(WORKFLOWS) as WorkflowName[];

/** A workflow's name as calls carry it. */
export const WorkflowNameSchema = oneOf(...WORKFLOW_NAMES);

/** A workflow's agent tool verb: `container.upgrade-many` is `container-upgrade-many`, which scripts call as `container_upgrade_many`. */
export function workflowVerb(name: WorkflowName): string {
	return name.replace(".", "-");
}
