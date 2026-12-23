// The Portainer workflows as data: each one's tick, parameters, and one-line description. The server facet checks and runs
// them, the worker facet offers each as a typed Code Mode tool, and the page calls the same names.

import { arr, bool, int, lit, map, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";

/** The ticks that give workflows, from the least to the most. */
export type WorkflowTick = "read" | "inspect" | "operate";

/** A workflow's parameters by name, which its agent tool takes beside the endpoint's id. */
type Fields = Parameters<typeof obj>[0];

function workflow<const F extends Fields>(tick: WorkflowTick, description: string, fields: F) {
	return { tick, description, fields, params: obj(fields) };
}

const Name = str({ min: 1, max: 255 });
const ImageRef = str({ min: 1, max: 512 });
const Seconds = int({ min: 0, max: 600 });
const StringMap = map(str({ max: 4096 }));

/** Which Portainer environment: its id or name; left out, the only Docker environment there is. */
const environment = opt(union([int({ min: 1 }), Name]));
const container = Name;
const stack = union([int({ min: 1 }), Name]);
/** Destructive workflows take a literal `confirm: true`, so none runs from a call that only guessed its arguments. */
const confirm = lit(true);
const StackEnv = arr(obj({ name: Name, value: str({ max: 32_768 }) }), { max: 500 });
const ComposeText = str({ min: 1, max: 262_144 });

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
		{ environment, name: str({ min: 1, max: 200 }), content: ComposeText, env: opt(StackEnv) },
	),
	"stack.update": workflow(
		"operate",
		"Replaces a stack's Compose file and redeploys it; variables stay unless `env` replaces them all.",
		{
			environment,
			stack,
			content: ComposeText,
			env: opt(StackEnv),
			prune: opt(bool()),
			pull: opt(bool()),
		},
	),
	"stack.pull-and-update": workflow(
		"operate",
		"Redeploys a stack as it is, pulling its images again. Prefer this over container-upgrade for stack containers.",
		{ environment, stack, prune: opt(bool()) },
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
		{ environment, unmanaged: opt(bool()) },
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
			tail: opt(int({ min: 1, max: 2000 })),
			since: opt(str({ pattern: "^[0-9]{1,12}(\\.[0-9]{1,9})?$" })),
		},
	),
	"container.stats": workflow(
		"read",
		"Measures a running container's CPU, memory, network and disk use once, over about a second.",
		{ environment, container },
	),
	"container.start": workflow("operate", "Starts a container.", { environment, container }),
	"container.stop": workflow("operate", "Stops a container.", { environment, container, timeout: opt(Seconds) }),
	"container.restart": workflow("operate", "Restarts a container.", { environment, container, timeout: opt(Seconds) }),
	"container.exec": workflow(
		"operate",
		"Runs one short, non-interactive command in a container (an argument list, no shell) and answers its output.",
		{
			environment,
			container,
			command: arr(str({ max: 32_768 }), { min: 1, max: 256 }),
			user: opt(Name),
			workdir: opt(str({ min: 1, max: 4096 })),
			timeout: opt(int({ min: 1, max: 600 })),
		},
	),
	"container.upgrade": workflow(
		"operate",
		"Pulls a standalone container's image and recreates the container, putting the old one back if the new one doesn't start.",
		{
			environment,
			container,
			image: opt(ImageRef),
			timeout: opt(Seconds),
			wait: opt(int({ min: 3, max: 300 })),
			force: opt(bool()),
			allowStack: opt(bool()),
		},
	),
	"container.upgrade-many": workflow(
		"operate",
		"Upgrades several standalone containers one after another, stopping at the first that could not be put back.",
		{
			environment,
			containers: arr(container, { min: 1, max: 50 }),
			timeout: opt(Seconds),
			wait: opt(int({ min: 3, max: 300 })),
			force: opt(bool()),
		},
	),
	"container.delete": workflow(
		"operate",
		"Deletes a container; `force` also deletes a running one. Needs `confirm: true`, once a person agreed.",
		{ environment, container, force: opt(bool()), confirm },
	),

	"image.list": workflow("read", "Lists an environment's images.", { environment }),
	"image.inspect": workflow("inspect", "Reads one image's facts.", { environment, image: ImageRef }),
	"image.pull": workflow("operate", "Pulls an image.", { environment, image: ImageRef }),
	"image.update-check": workflow(
		"inspect",
		"Compares a local image with its registry's current digest, pulling nothing.",
		{ environment, image: ImageRef },
	),
	"image.delete": workflow("operate", "Deletes an image. Needs `confirm: true`, once a person agreed.", {
		environment,
		image: ImageRef,
		force: opt(bool()),
		confirm,
	}),
	"image.prune": workflow(
		"operate",
		"Deletes dangling images, or every unused one with `allUnused`. Needs `confirm: true`, once a person agreed.",
		{ environment, allUnused: opt(bool()), confirm },
	),

	"network.list": workflow("read", "Lists an environment's networks.", { environment }),
	"network.inspect": workflow("inspect", "Reads one network and the containers on it.", {
		environment,
		network: Name,
	}),
	"network.create": workflow("operate", "Creates a network.", {
		environment,
		name: Name,
		driver: opt(Name),
		internal: opt(bool()),
		attachable: opt(bool()),
		ipv6: opt(bool()),
		labels: opt(StringMap),
		options: opt(StringMap),
	}),
	"network.delete": workflow("operate", "Deletes a network. Needs `confirm: true`, once a person agreed.", {
		environment,
		network: Name,
		confirm,
	}),

	"volume.list": workflow("read", "Lists an environment's volumes.", { environment }),
	"volume.inspect": workflow("inspect", "Reads one volume and the containers that use it.", {
		environment,
		volume: Name,
	}),
	"volume.create": workflow("operate", "Creates a volume.", {
		environment,
		name: Name,
		driver: opt(Name),
		labels: opt(StringMap),
		options: opt(StringMap),
	}),
	"volume.delete": workflow("operate", "Deletes a volume and its data. Needs `confirm: true`, once a person agreed.", {
		environment,
		volume: Name,
		force: opt(bool()),
		confirm,
	}),
	"volume.prune": workflow(
		"operate",
		"Deletes unused anonymous volumes, or every unused one with `allUnused`. Needs `confirm: true`, once a person agreed.",
		{ environment, allUnused: opt(bool()), confirm },
	),
} as const;

export type WorkflowName = keyof typeof WORKFLOWS;
export type WorkflowParams<N extends WorkflowName> = Static<(typeof WORKFLOWS)[N]["params"]>;

export const WORKFLOW_NAMES = Object.keys(WORKFLOWS) as WorkflowName[];

/** A workflow's name as calls carry it. */
export const WorkflowNameSchema = oneOf(...WORKFLOW_NAMES);

/** A workflow's agent tool verb: `container.upgrade-many` is `container-upgrade-many`. */
export function workflowVerb(name: WorkflowName): string {
	return name.replace(".", "-");
}
