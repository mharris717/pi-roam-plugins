// What each workflow answers, as the agent's tools show it (`api()` in Code Mode). The objects are open: a field a newer
// Portainer or Docker leaves out or adds never turns a finished change into a failed call.

import {
	arr,
	bool,
	described,
	int,
	map,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type Schema,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import type { WorkflowName } from "./workflows.ts";

type Fields = Parameters<typeof obj>[0];

const open = <const F extends Fields>(fields: F) => obj(fields, { open: true });
/** A value Docker or Portainer may not have. */
const maybe = <T extends Schema>(schema: T, about?: string) => {
	const value = union([schema, nul()]);
	return opt(about === undefined ? value : described(value, about));
};
const strings = arr(str());
const time = maybe(str());
const labels = map(str());

const ENVIRONMENT = {
	id: int(),
	name: str(),
	type: str(),
	docker: described(bool(), "Whether these tools cover it."),
	status: oneOf("up", "down"),
	url: maybe(str()),
	dockerVersion: maybe(str()),
	swarm: bool(),
	containers: open({ total: int(), running: int(), stopped: int(), unhealthy: int() }),
	stacks: int(),
	images: int(),
	volumes: int(),
	snapshotAt: maybe(str(), "When Portainer took these counts."),
};
const Environment = open(ENVIRONMENT);

const STACK = {
	id: int(),
	name: str(),
	environmentId: int(),
	type: str(),
	status: oneOf("active", "inactive", "deploying", "error", "unknown"),
	source: oneOf("file", "git"),
	repository: maybe(str()),
	variableNames: strings,
	updatedAt: time,
	error: maybe(str()),
};
const Stack = open(STACK);

const CONTAINER = {
	id: str(),
	name: str(),
	image: str(),
	state: described(str(), "running, exited, paused, restarting, created or dead"),
	status: str(),
	health: maybe(str()),
	stack: maybe(str(), "Its Compose project or Swarm stack."),
	service: maybe(str()),
	swarmService: maybe(str()),
	ports: strings,
	portainer: bool(),
	createdAt: time,
};
const Container = open(CONTAINER);

const Mount = open({ type: str(), source: maybe(str()), destination: str(), readOnly: bool() });
const Acted = open({ container: str(), id: str(), state: maybe(str()), exitCode: maybe(int()) });

const UPGRADE = {
	container: str(),
	status: described(oneOf("upgraded", "rolled-back", "up-to-date"), "rolled-back: the old container runs again"),
	id: str(),
	image: str(),
	previousId: opt(str()),
	running: opt(bool()),
	health: maybe(str()),
	reason: maybe(str(), "Why it was rolled back, or what an upgrade left behind."),
	previousImageId: opt(str()),
	imageId: opt(str()),
};

const NETWORK = {
	id: str(),
	name: str(),
	driver: str(),
	scope: str(),
	internal: bool(),
	attachable: bool(),
};
const VOLUME = { name: str(), driver: str(), mountpoint: maybe(str()), createdAt: time };
const Pruned = open({ deleted: arr(unknown()), reclaimedBytes: num() });
const Deleted = open({ deleted: str() });
const DeletedStack = open({ deleted: str(), id: int() });
const DeletedContainer = open({ deleted: str(), id: str() });

export const ANSWERS = {
	"endpoint.list": arr(Environment),
	"endpoint.resolve": Environment,
	"endpoint.inspect": open({
		...ENVIRONMENT,
		groupId: maybe(int()),
		tagIds: arr(int()),
		publicUrl: maybe(str()),
		cpus: maybe(num()),
		memoryBytes: maybe(num()),
		nodes: maybe(int()),
	}),
	"endpoint.ping": open({ environment: str(), ok: bool(), milliseconds: num() }),
	"endpoint.docker-info": open({
		name: maybe(str()),
		serverVersion: maybe(str()),
		operatingSystem: maybe(str()),
		kernel: maybe(str()),
		architecture: maybe(str()),
		cpus: maybe(num()),
		memoryBytes: maybe(num()),
		storageDriver: maybe(str()),
		loggingDriver: maybe(str()),
		containers: open({ total: maybe(int()), running: maybe(int()), stopped: maybe(int()) }),
		images: maybe(int()),
		swarm: str(),
		liveRestore: bool(),
		warnings: strings,
	}),
	"endpoint.docker-version": open({
		version: maybe(str()),
		apiVersion: maybe(str()),
		minApiVersion: maybe(str()),
		os: maybe(str()),
		architecture: maybe(str()),
	}),
	"endpoint.system-df": open({
		images: open({ count: int(), sizeBytes: num(), unused: int() }),
		containers: open({ count: int(), sizeBytes: num() }),
		volumes: open({ count: int(), sizeBytes: num(), unused: int() }),
		buildCache: open({ count: int(), sizeBytes: num() }),
	}),

	"stack.list": arr(Stack),
	"stack.resolve": Stack,
	"stack.file": open({ ...STACK, content: str() }),
	"stack.create-standalone": Stack,
	"stack.update": Stack,
	"stack.pull-and-update": Stack,
	"stack.start": Stack,
	"stack.stop": Stack,
	"stack.delete": DeletedStack,

	"container.list": arr(Container),
	"container.resolve": Container,
	"container.inspect": open({
		...CONTAINER,
		imageId: maybe(str()),
		startedAt: time,
		finishedAt: time,
		exitCode: maybe(int()),
		outOfMemory: bool(),
		error: maybe(str()),
		restarts: int(),
		restartPolicy: str(),
		entrypoint: maybe(strings),
		command: maybe(strings),
		workingDir: maybe(str()),
		user: maybe(str()),
		environmentNames: strings,
		labels,
		networkMode: maybe(str()),
		networks: arr(open({ name: str(), address: maybe(str()), aliases: strings })),
		mounts: arr(Mount),
		privileged: bool(),
		memoryLimitBytes: maybe(num()),
	}),
	"container.compose": open({ container: str(), content: str() }),
	"container.mounts": arr(Mount),
	"container.logs": open({
		container: str(),
		id: str(),
		lines: arr(open({ time: str(), stream: oneOf("stdout", "stderr"), text: str() })),
		next: maybe(str(), "Pass it as `since` to read on."),
		truncated: bool(),
	}),
	"container.stats": open({
		container: str(),
		id: str(),
		cpuPercent: maybe(num(), "Of one core: two busy cores are 200."),
		cores: maybe(num()),
		memoryBytes: maybe(num()),
		memoryLimitBytes: maybe(num()),
		receivedBytes: num(),
		sentBytes: num(),
		readBytes: num(),
		writtenBytes: num(),
		processes: maybe(num()),
	}),
	"container.start": Acted,
	"container.stop": Acted,
	"container.restart": Acted,
	"container.exec": open({
		container: str(),
		exitCode: maybe(int()),
		stdout: str(),
		stderr: str(),
		truncated: bool(),
	}),
	"container.upgrade": open(UPGRADE),
	"container.upgrade-many": open({
		results: arr(
			open({
				...UPGRADE,
				status: oneOf("upgraded", "rolled-back", "up-to-date", "failed"),
				id: opt(str()),
				image: opt(str()),
			}),
		),
		skipped: described(strings, "Not tried, after one couldn't be put back."),
	}),
	"container.delete": DeletedContainer,

	"image.list": arr(open({ id: str(), tags: strings, sizeBytes: num(), createdAt: time })),
	"image.inspect": open({
		id: str(),
		tags: strings,
		digests: strings,
		createdAt: time,
		sizeBytes: num(),
		platform: str(),
		entrypoint: maybe(strings),
		command: maybe(strings),
		exposedPorts: strings,
		labels,
	}),
	"image.pull": open({ image: str(), id: str(), changed: bool() }),
	"image.update-check": open({
		image: str(),
		localDigests: strings,
		remoteDigest: maybe(str()),
		updateAvailable: maybe(bool()),
	}),
	"image.delete": open({ deleted: str(), steps: arr(unknown()) }),
	"image.prune": Pruned,

	"network.list": arr(open(NETWORK)),
	"network.inspect": open({
		...NETWORK,
		subnets: arr(open({ subnet: maybe(str()), gateway: maybe(str()) })),
		labels,
		options: labels,
		containers: arr(open({ id: str(), name: maybe(str()), address: maybe(str()) })),
	}),
	"network.create": open({ name: str(), id: str(), warning: maybe(str()) }),
	"network.delete": Deleted,

	"volume.list": arr(open(VOLUME)),
	"volume.inspect": open({ ...VOLUME, labels, options: labels, usedBy: strings }),
	"volume.create": open(VOLUME),
	"volume.delete": Deleted,
	"volume.prune": Pruned,
} as const satisfies { readonly [N in WorkflowName]: Schema };
