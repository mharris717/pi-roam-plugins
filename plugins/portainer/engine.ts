// Runs the Portainer workflows (`workflows.ts`) against one endpoint: resolves environments, stacks and containers by id
// or name, answers compact JSON, and keeps secret values (stack variables, container environment) on the server.

import { randomBytes } from "node:crypto";
import { HttpFailure, LONG_TIMEOUT_MS, type PortainerClient, type RequestOptions } from "./client.ts";
import { portainerError } from "./contract.ts";
import {
	type DockerJson,
	demultiplex,
	envNames,
	nextSince,
	ownEnv,
	parseImage,
	parseLogs,
	statsOf,
	toYaml,
} from "./docker.ts";
import type { ContainerRow, EnvironmentRow, StackRow } from "./rows.ts";
import { RollbackFailure, recreate, refuseIrreplaceable, type UpgradeDocker, unparked } from "./upgrade.ts";
import type { WorkflowName, WorkflowParams } from "./workflows.ts";

export interface EngineOptions {
	/** Runs `act` alone among changes of the same thing; refuses while one is under way. */
	readonly exclusive: <T>(key: string, act: () => Promise<T>) => Promise<T>;
	readonly signal?: AbortSignal | undefined;
	readonly sleep?: (ms: number) => Promise<void>;
	readonly now?: () => number;
}

type Ref = string | number | undefined;

interface Environment {
	readonly id: number;
	readonly name: string;
	readonly raw: DockerJson;
}

const ENVIRONMENT_TYPES: Readonly<Record<number, string>> = {
	1: "docker",
	2: "docker-agent",
	3: "azure",
	4: "docker-edge-agent",
	5: "kubernetes",
	6: "kubernetes-agent",
	7: "kubernetes-edge-agent",
};
const DOCKER_TYPES = new Set([1, 2, 4]);
const STACK_STATUS: Readonly<Record<number, StackRow["status"]>> = {
	1: "active",
	2: "inactive",
	3: "deploying",
	4: "error",
};
const STACK_TYPES: Readonly<Record<number, string>> = { 1: "swarm", 2: "compose", 3: "kubernetes" };
const DEPLOYING = 3;
const DEPLOY_FAILED = 4;
const MAX_LOG_BYTES = 4 * 1024 * 1024;
const MAX_EXEC_BYTES = 256 * 1024;

/**
 * What a change of a container holds: its name, not its id. During an upgrade the new container has the name and the
 * old one a parked name made from it, and nothing else may touch either.
 */
const containerKey = (env: Environment, name: string) => `container:${env.id}:${unparked(name)}`;
/** What a change of a stack holds: its Compose project, which an upgrade of one of its containers knows it by. */
const stackKey = (environment: unknown, name: unknown) => `stack:${environment}:${name}`;

const isoSeconds = (seconds: unknown): string | null =>
	typeof seconds === "number" && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;

/** A Docker timestamp; its zero time ("not yet") is `null`. */
const dockerTime = (time: unknown): string | null =>
	typeof time === "string" && !time.startsWith("0001-") ? time : null;

const seg = encodeURIComponent;
/** An image reference as a path segment sequence: Docker's routes take its slashes as they are. */
const imagePath = (image: string): string => image.split("/").map(seg).join("/");

export class PortainerEngine {
	readonly #client: PortainerClient;
	readonly #options: EngineOptions;

	constructor(client: PortainerClient, options: EngineOptions) {
		this.#client = client;
		this.#options = options;
	}

	async run(name: WorkflowName, params: object): Promise<unknown> {
		const act = this.#workflows[name] as (params: object) => Promise<unknown>;
		return act(params);
	}

	// biome-ignore lint/suspicious/noExplicitAny: Portainer's and Docker's answers are read field by field, defensively.
	#json(path: string, options: RequestOptions = {}): Promise<any> {
		return this.#client.json(path, { signal: this.#options.signal, ...options });
	}

	// biome-ignore lint/suspicious/noExplicitAny: Portainer's and Docker's answers are read field by field, defensively.
	#docker(env: Environment, path: string, options: RequestOptions = {}): Promise<any> {
		return this.#json(`/api/endpoints/${env.id}/docker${path}`, options);
	}

	async #environments(): Promise<Environment[]> {
		const rows = await this.#json("/api/endpoints", { query: { limit: 0 } });
		if (!Array.isArray(rows)) throw portainerError("That address answers, but not as Portainer's API does.");
		return rows.map((raw: DockerJson) => ({ id: raw.Id, name: String(raw.Name), raw }));
	}

	async #environment(ref: Ref): Promise<Environment> {
		const all = await this.#environments();
		const list = () => all.map(({ id, name }) => `${name} (${id})`).join(", ") || "none";
		if (ref === undefined) {
			const docker = all.filter(({ raw }) => DOCKER_TYPES.has(raw.Type));
			if (docker.length === 1) return docker[0]!;
			throw portainerError(`Say which \`environment\` you mean. Portainer has: ${list()}.`);
		}
		const found = pick(all, ref, `environments`);
		if (found === undefined) throw portainerError(`No environment "${ref}". Portainer has: ${list()}.`);
		return found;
	}

	async #dockerEnvironment(ref: Ref): Promise<Environment> {
		const env = await this.#environment(ref);
		if (!DOCKER_TYPES.has(env.raw.Type)) {
			const type = ENVIRONMENT_TYPES[env.raw.Type] ?? "unknown";
			throw portainerError(`${env.name} is a ${type} environment. These workflows cover Docker environments only.`);
		}
		return env;
	}

	async #stacks(env?: Environment): Promise<DockerJson[]> {
		const rows: DockerJson[] = (await this.#json("/api/stacks")) ?? [];
		return env === undefined ? rows : rows.filter((row) => row.EndpointId === env.id);
	}

	async #stack(envRef: Ref, ref: string | number): Promise<DockerJson> {
		const env = envRef === undefined ? undefined : await this.#environment(envRef);
		const rows = await this.#stacks(env);
		const found = pick(
			rows.map((raw) => ({ id: raw.Id as number, name: String(raw.Name), raw })),
			ref,
			"stacks",
		);
		if (found === undefined) {
			throw portainerError(
				`No stack "${ref}"${env ? ` in ${env.name}` : ""}. Portainer manages: ${rows.map((row) => row.Name).join(", ") || "none"}.`,
			);
		}
		return found.raw;
	}

	/** Resolves a container by exact name, id, or unambiguous id prefix. */
	async #container(env: Environment, ref: string): Promise<DockerJson> {
		const rows: DockerJson[] = await this.#docker(env, "/containers/json", { query: { all: 1 } });
		const name = ref.replace(/^\//, "");
		const named = rows.find((row) => (row.Names ?? []).includes(`/${name}`));
		if (named !== undefined) return named;
		const byId = /^[a-f0-9]{4,64}$/.test(name) ? rows.filter((row) => String(row.Id).startsWith(name)) : [];
		if (byId.length === 1) return byId[0]!;
		if (byId.length > 1) throw portainerError(`"${ref}" is the start of several container ids. Give more of it.`);
		throw portainerError(`No container "${ref}" in ${env.name}.`);
	}

	async #found(params: { readonly environment?: Ref; readonly container: string }) {
		const env = await this.#dockerEnvironment(params.environment);
		const row = await this.#container(env, params.container);
		return { env, row, id: String(row.Id), name: containerName(row) };
	}

	#inspect(env: Environment, id: string): Promise<DockerJson> {
		return this.#docker(env, `/containers/${seg(id)}/json`);
	}

	/** Adds the MAC address someone chose to `full`: Docker's API 1.52 and newer leave it out of an inspect, 1.44 doesn't. */
	async #chosenMac(env: Environment, full: DockerJson): Promise<void> {
		if (full.Config == null || full.Config.MacAddress) return;
		const earlier = await this.#docker(env, `/v1.44/containers/${seg(String(full.Id))}/json`).catch(() => null);
		if (earlier?.Config?.MacAddress) full.Config.MacAddress = earlier.Config.MacAddress;
	}

	#guardPortainer(row: DockerJson, act: string): void {
		if (!isPortainer(row)) return;
		throw portainerError(
			`${containerName(row)} is Portainer itself, and ${act} it would cut off the connection doing so. Do that on its host.`,
		);
	}

	/** The header naming Portainer's stored registry for `reference`, so its credentials stay in Portainer. */
	async #registryHeader(env: Environment, reference: string): Promise<Record<string, string>> {
		const wanted = parseImage(reference)?.registry;
		if (wanted === undefined) return {};
		const rows = await this.#json(`/api/endpoints/${env.id}/registries`).catch(() => []);
		const hostOf = (url: unknown) =>
			String(url ?? "")
				.replace(/^https?:\/\//, "")
				.split("/")[0];
		const found = (Array.isArray(rows) ? rows : []).find((row: DockerJson) => hostOf(row.URL) === wanted);
		if (found === undefined) return {};
		return { "x-registry-auth": Buffer.from(JSON.stringify({ registryId: found.Id })).toString("base64") };
	}

	async #pull(env: Environment, reference: string): Promise<DockerJson> {
		const image = parseImage(reference);
		if (image === undefined) {
			throw portainerError(`"${reference}" is an image id, not a name a registry knows. Give an \`image\` to pull.`);
		}
		const headers = await this.#registryHeader(env, reference);
		const { body } = await this.#client.bytes(`/api/endpoints/${env.id}/docker/images/create`, {
			method: "POST",
			query: { fromImage: image.name, tag: image.tag },
			headers,
			timeoutMs: LONG_TIMEOUT_MS,
			signal: this.#options.signal,
		});
		// Docker answers 200 first and reports a failed pull in the progress lines after it.
		for (const line of body.toString("utf8").split("\n")) {
			if (!line.includes('"error"')) continue;
			let failure: unknown;
			try {
				failure = (JSON.parse(line) as { error?: unknown }).error;
			} catch {
				continue;
			}
			if (typeof failure === "string") throw portainerError(this.#client.redact(`Pulling ${reference}: ${failure}`));
		}
		return this.#docker(env, `/images/${imagePath(reference)}/json`);
	}

	/** Waits for the deployment Portainer started for stack `id` (a newer Portainer deploys in the background). */
	async #deployed(id: number): Promise<DockerJson> {
		const now = this.#options.now ?? Date.now;
		const deadline = now() + LONG_TIMEOUT_MS;
		for (;;) {
			const stack: DockerJson = await this.#json(`/api/stacks/${id}`);
			if (stack.Status === DEPLOY_FAILED) {
				const why = ((stack.DeploymentStatus ?? []) as DockerJson[]).findLast((step) => step.Message)?.Message;
				throw portainerError(`Portainer couldn't deploy ${stack.Name}: ${why ?? "it gave no reason"}`);
			}
			if (stack.Status !== DEPLOYING) return stack;
			if (now() > deadline)
				throw portainerError(`${stack.Name} is still deploying. Check stack_list for its outcome.`);
			await this.#sleep(1_000);
		}
	}

	async #sleep(ms: number): Promise<void> {
		if (this.#options.sleep) return this.#options.sleep(ms);
		await new Promise((resolve) => setTimeout(resolve, ms));
	}

	async #redeploy(
		stack: DockerJson,
		change: { content?: string; env?: readonly object[] | undefined; prune: boolean; pull: boolean },
	): Promise<unknown> {
		const id = Number(stack.Id);
		if (stack.Type === 3) throw portainerError(`${stack.Name} is a Kubernetes stack. Redeploy it in Portainer.`);
		return this.#options.exclusive(stackKey(stack.EndpointId, stack.Name), async () => {
			const env = change.env ?? stack.Env ?? [];
			const common = {
				Env: env,
				Prune: change.prune,
				// The field's name before and after Portainer 2.33.
				PullImage: change.pull,
				RepullImageAndRedeploy: change.pull,
			};
			const query = { endpointId: stack.EndpointId };
			if (stack.GitConfig != null) {
				if (change.content !== undefined) {
					throw portainerError(
						`${stack.Name} is deployed from Git. Change its file there, then use stack_pull_and_update.`,
					);
				}
				const auth = stack.GitConfig.Authentication;
				await this.#json(`/api/stacks/${id}/git/redeploy`, {
					method: "PUT",
					query,
					body: {
						...common,
						RepositoryReferenceName: stack.GitConfig.ReferenceName ?? "",
						// An empty password keeps the one Portainer has.
						RepositoryAuthentication: auth != null,
						RepositoryUsername: auth?.Username ?? "",
						RepositoryPassword: "",
					},
					timeoutMs: LONG_TIMEOUT_MS,
				});
			} else {
				const content = change.content ?? (await this.#json(`/api/stacks/${id}/file`))?.StackFileContent;
				if (typeof content !== "string") throw portainerError(`Portainer has no Compose file for ${stack.Name}.`);
				await this.#json(`/api/stacks/${id}`, {
					method: "PUT",
					query,
					body: { ...common, StackFileContent: content },
					timeoutMs: LONG_TIMEOUT_MS,
				});
			}
			return stackSummary(await this.#deployed(id));
		});
	}

	#upgradeDocker(env: Environment): UpgradeDocker {
		// Once an upgrade changes anything it runs to its end or its rollback: the caller's cancellation doesn't reach it.
		const detached = { signal: undefined };
		const post = (path: string, options: RequestOptions = {}) =>
			this.#docker(env, path, { method: "POST", ...detached, ...options });
		return {
			inspect: (id) => this.#docker(env, `/containers/${seg(id)}/json`, detached),
			inspectImage: (image) => this.#docker(env, `/images/${imagePath(image)}/json`, detached).catch(() => null),
			create: async (name, body) => String((await post("/containers/create", { query: { name }, body })).Id),
			connect: async (network, id, endpoint) => {
				await post(`/networks/${seg(network)}/connect`, { body: { Container: id, EndpointConfig: endpoint } });
			},
			rename: async (id, name) => {
				await post(`/containers/${seg(id)}/rename`, { query: { name } });
			},
			start: async (id) => {
				await post(`/containers/${seg(id)}/start`, { timeoutMs: 120_000 });
			},
			stop: async (id, timeout) => {
				await post(`/containers/${seg(id)}/stop`, { query: { t: timeout }, timeoutMs: stopTimeout(timeout) });
			},
			remove: async (id) => {
				await this.#docker(env, `/containers/${seg(id)}`, { method: "DELETE", query: { force: 1 }, ...detached });
			},
			sleep: (ms) => this.#sleep(ms),
		};
	}

	async #upgrade(params: WorkflowParams<"container.upgrade">): Promise<unknown> {
		const { env, row, id, name } = await this.#found(params);
		this.#guardPortainer(row, "upgrading");
		const { swarmService, stack: project } = containerSummary(row);
		if (swarmService !== null) {
			throw portainerError(
				`${name} is a task of the Swarm service ${swarmService}, and Swarm would replace it. Redeploy its stack with stack_pull_and_update, or update the service in Portainer.`,
			);
		}
		if (project && params.allowStack !== true) {
			throw portainerError(
				`${name} belongs to the Compose stack ${project}. Use stack_pull_and_update, or pass \`allowStack: true\` to recreate only this container.`,
			);
		}
		// They name this container by id: the new one's would leave them without a network at their next start.
		const riders = ((await this.#docker(env, "/containers/json", { query: { all: 1 } })) as DockerJson[]).filter(
			(one) => one.HostConfig?.NetworkMode === `container:${id}`,
		);
		if (riders.length > 0) {
			throw portainerError(
				`${riders.map(containerName).join(", ")} runs on ${name}'s network and would lose it. Recreate them together by hand.`,
			);
		}
		const upgrade = async () => {
			const old = await this.#inspect(env, id);
			refuseIrreplaceable(old);
			await this.#chosenMac(env, old);
			const image = params.image ?? String(old.Config?.Image ?? "");
			const pulled = await this.#pull(env, image);
			if (pulled.Id === old.Image && image === old.Config?.Image && params.force !== true) {
				return { container: name, id, status: "up-to-date", image };
			}
			const outcome = await recreate(this.#upgradeDocker(env), old, image, {
				timeout: params.timeout,
				waitMs: params.wait === undefined ? undefined : params.wait * 1000,
				suffix: randomBytes(3).toString("hex"),
			});
			return { ...outcome, image, previousImageId: old.Image, imageId: pulled.Id };
		};
		const alone = () => this.#options.exclusive(containerKey(env, name), upgrade);
		// A redeploy of the stack in the middle would replace the containers this one works on.
		return project ? this.#options.exclusive(stackKey(env.id, project), alone) : alone();
	}

	async #act(
		params: { readonly environment?: Ref; readonly container: string; readonly timeout?: number | undefined },
		verb: "start" | "stop" | "restart",
	): Promise<unknown> {
		const { env, row, id, name } = await this.#found(params);
		if (verb !== "start") this.#guardPortainer(row, verb === "stop" ? "stopping" : "restarting");
		return this.#options.exclusive(containerKey(env, name), async () => {
			await this.#docker(env, `/containers/${seg(id)}/${verb}`, {
				method: "POST",
				query: { t: params.timeout },
				timeoutMs: stopTimeout(params.timeout),
			});
			const { State: state = {} } = await this.#inspect(env, id);
			return { container: name, id, state: state.Status ?? null, exitCode: state.Running ? null : state.ExitCode };
		});
	}

	readonly #workflows: { readonly [N in WorkflowName]: (params: WorkflowParams<N>) => Promise<unknown> } = {
		"endpoint.list": async () => (await this.#environments()).map(({ raw }) => environmentSummary(raw)),
		"endpoint.resolve": async ({ environment }) => environmentSummary((await this.#environment(environment)).raw),
		"endpoint.inspect": async ({ environment }) => {
			const { raw } = await this.#environment(environment);
			const snapshot = raw.Snapshots?.[0] ?? {};
			return {
				...environmentSummary(raw),
				groupId: raw.GroupId ?? null,
				tagIds: raw.TagIds ?? [],
				publicUrl: raw.PublicURL || null,
				cpus: snapshot.TotalCPU ?? null,
				memoryBytes: snapshot.TotalMemory ?? null,
				nodes: snapshot.NodeCount ?? null,
			};
		},
		"endpoint.ping": async ({ environment }) => {
			const env = await this.#dockerEnvironment(environment);
			const started = Date.now();
			await this.#client.bytes(`/api/endpoints/${env.id}/docker/_ping`, { signal: this.#options.signal });
			return { environment: env.name, ok: true, milliseconds: Date.now() - started };
		},
		"endpoint.docker-info": async ({ environment }) => {
			const info = await this.#docker(await this.#dockerEnvironment(environment), "/info");
			return {
				name: info.Name,
				serverVersion: info.ServerVersion,
				operatingSystem: info.OperatingSystem,
				kernel: info.KernelVersion,
				architecture: info.Architecture,
				cpus: info.NCPU,
				memoryBytes: info.MemTotal,
				storageDriver: info.Driver,
				loggingDriver: info.LoggingDriver,
				containers: { total: info.Containers, running: info.ContainersRunning, stopped: info.ContainersStopped },
				images: info.Images,
				swarm: info.Swarm?.LocalNodeState ?? "inactive",
				liveRestore: info.LiveRestoreEnabled ?? false,
				warnings: info.Warnings ?? [],
			};
		},
		"endpoint.docker-version": async ({ environment }) => {
			const version = await this.#docker(await this.#dockerEnvironment(environment), "/version");
			return {
				version: version.Version,
				apiVersion: version.ApiVersion,
				minApiVersion: version.MinAPIVersion,
				os: version.Os,
				architecture: version.Arch,
			};
		},
		"endpoint.system-df": async ({ environment }) => {
			const env = await this.#dockerEnvironment(environment);
			return diskUsage(await this.#docker(env, "/system/df", { timeoutMs: 120_000 }));
		},

		"stack.list": async ({ environment }) => {
			const env = environment === undefined ? undefined : await this.#environment(environment);
			return (await this.#stacks(env)).map(stackSummary);
		},
		"stack.resolve": async ({ environment, stack }) => stackSummary(await this.#stack(environment, stack)),
		"stack.file": async ({ environment, stack }) => {
			const found = await this.#stack(environment, stack);
			const file = await this.#json(`/api/stacks/${found.Id}/file`);
			return { ...stackSummary(found), content: String(file?.StackFileContent ?? "") };
		},
		"stack.create-standalone": async ({ environment, name, content, env: variables }) => {
			const env = await this.#dockerEnvironment(environment);
			const made = await this.#json("/api/stacks/create/standalone/string", {
				method: "POST",
				query: { endpointId: env.id },
				body: { Name: name, StackFileContent: content, Env: variables ?? [] },
				timeoutMs: LONG_TIMEOUT_MS,
			});
			return stackSummary(await this.#deployed(Number(made.Id)));
		},
		"stack.update": async ({ environment, stack, content, env, prune, pull }) =>
			this.#redeploy(await this.#stack(environment, stack), {
				content,
				env,
				prune: prune ?? false,
				pull: pull ?? false,
			}),
		"stack.pull-and-update": async ({ environment, stack, prune }) =>
			this.#redeploy(await this.#stack(environment, stack), { prune: prune ?? false, pull: true }),
		"stack.start": async ({ environment, stack }) =>
			this.#switchStack(await this.#stack(environment, stack), "start"),
		"stack.stop": async ({ environment, stack }) => this.#switchStack(await this.#stack(environment, stack), "stop"),
		"stack.delete": async ({ environment, stack }) => {
			const found = await this.#stack(environment, stack);
			return this.#options.exclusive(stackKey(found.EndpointId, found.Name), async () => {
				await this.#json(`/api/stacks/${found.Id}`, {
					method: "DELETE",
					query: { endpointId: found.EndpointId },
					timeoutMs: LONG_TIMEOUT_MS,
				});
				return { deleted: found.Name, id: found.Id };
			});
		},

		"container.list": async ({ environment, unmanaged }) => {
			const env = await this.#dockerEnvironment(environment);
			const rows: DockerJson[] = await this.#docker(env, "/containers/json", { query: { all: 1 } });
			return rows
				.map(containerSummary)
				.filter((row) => unmanaged !== true || (row.stack === null && row.swarmService === null))
				.sort((a, b) => a.name.localeCompare(b.name));
		},
		"container.resolve": async (params) => containerSummary((await this.#found(params)).row),
		"container.inspect": async (params) => {
			const { env, row, id } = await this.#found(params);
			const full = await this.#inspect(env, id);
			const { Config: config = {}, HostConfig: host = {}, State: state = {} } = full;
			return {
				...containerSummary(row),
				imageId: full.Image,
				startedAt: dockerTime(state.StartedAt),
				finishedAt: dockerTime(state.FinishedAt),
				exitCode: state.ExitCode ?? null,
				outOfMemory: state.OOMKilled ?? false,
				error: state.Error || null,
				restarts: full.RestartCount ?? 0,
				restartPolicy: host.RestartPolicy?.Name || "no",
				entrypoint: config.Entrypoint ?? null,
				command: config.Cmd ?? null,
				workingDir: config.WorkingDir || null,
				user: config.User || null,
				environmentNames: envNames(config.Env),
				labels: config.Labels ?? {},
				networkMode: host.NetworkMode ?? null,
				networks: Object.entries((full.NetworkSettings?.Networks ?? {}) as Record<string, DockerJson>).map(
					([name, network]) => ({ name, address: network.IPAddress || null, aliases: network.Aliases ?? [] }),
				),
				mounts: mountsOf(full),
				privileged: host.Privileged ?? false,
				memoryLimitBytes: host.Memory || null,
			};
		},
		"container.compose": async (params) => {
			const { env, id, name } = await this.#found(params);
			const full = await this.#inspect(env, id);
			await this.#chosenMac(env, full);
			const image = await this.#docker(env, `/images/${seg(String(full.Image))}/json`).catch(() => null);
			return { container: name, content: composeOf(full, image, name) };
		},
		"container.mounts": async (params) => {
			const { env, id } = await this.#found(params);
			return mountsOf(await this.#inspect(env, id));
		},
		"container.logs": async (params) => {
			const { env, id, name } = await this.#found(params);
			const { Config: config = {} } = await this.#inspect(env, id);
			const { body, truncated } = await this.#client.bytes(
				`/api/endpoints/${env.id}/docker/containers/${seg(id)}/logs`,
				{
					query: {
						stdout: 1,
						stderr: 1,
						timestamps: 1,
						tail: params.tail ?? (params.since === undefined ? 200 : 2000),
						since: params.since,
					},
					maxBytes: MAX_LOG_BYTES,
					truncate: true,
					signal: this.#options.signal,
				},
			);
			const lines = parseLogs(body, config.Tty === true, truncated);
			return {
				container: name,
				id,
				lines: lines.map((line) => ({ ...line, text: this.#client.redact(line.text) })),
				next: nextSince(lines) ?? params.since ?? null,
				truncated,
			};
		},
		"container.stats": async (params) => {
			const { env, row, id, name } = await this.#found(params);
			if (row.State !== "running") throw portainerError(`${name} isn't running, so it uses nothing.`);
			const stats = await this.#docker(env, `/containers/${seg(id)}/stats`, { query: { stream: false } });
			return { container: name, id, ...statsOf(stats) };
		},
		"container.start": (params) => this.#act(params, "start"),
		"container.stop": (params) => this.#act(params, "stop"),
		"container.restart": (params) => this.#act(params, "restart"),
		"container.exec": async (params) => {
			const { env, id, name } = await this.#found(params);
			const made = await this.#docker(env, `/containers/${seg(id)}/exec`, {
				method: "POST",
				body: {
					AttachStdout: true,
					AttachStderr: true,
					Tty: false,
					Cmd: params.command,
					...(params.user === undefined ? {} : { User: params.user }),
					...(params.workdir === undefined ? {} : { WorkingDir: params.workdir }),
				},
			});
			const seconds = params.timeout ?? 60;
			const { body, truncated } = await this.#client.bytes(
				`/api/endpoints/${env.id}/docker/exec/${seg(String(made.Id))}/start`,
				{
					method: "POST",
					body: { Detach: false, Tty: false },
					timeoutMs: seconds * 1000,
					late: `The command didn't end within ${seconds} s. It keeps running in ${name}: stop it there, or restart the container.`,
					maxBytes: MAX_EXEC_BYTES,
					truncate: true,
					signal: this.#options.signal,
				},
			);
			const parts = demultiplex(body, false);
			const textOf = (stream: string) =>
				this.#client.redact(
					parts
						.filter((part) => part.stream === stream)
						.map((part) => part.text)
						.join(""),
				);
			const { ExitCode: exitCode = null } = await this.#docker(env, `/exec/${seg(String(made.Id))}/json`);
			return { container: name, exitCode, stdout: textOf("stdout"), stderr: textOf("stderr"), truncated };
		},
		"container.upgrade": (params) => this.#upgrade(params),
		"container.upgrade-many": async ({ containers, ...common }) => {
			const results: unknown[] = [];
			for (const container of containers) {
				try {
					results.push(await this.#upgrade({ ...common, container }));
				} catch (error) {
					const reason = this.#client.redact(error instanceof Error ? error.message : String(error));
					results.push({ container, status: "failed", reason });
					if (error instanceof RollbackFailure) break;
				}
			}
			return { results, skipped: containers.slice(results.length) };
		},
		"container.delete": async (params) => {
			const { env, row, id, name } = await this.#found(params);
			this.#guardPortainer(row, "deleting");
			return this.#options.exclusive(containerKey(env, name), async () => {
				await this.#docker(env, `/containers/${seg(id)}`, {
					method: "DELETE",
					query: { force: params.force === true ? 1 : undefined },
				});
				return { deleted: name, id };
			});
		},

		"image.list": async ({ environment }) => {
			const rows: DockerJson[] = await this.#docker(await this.#dockerEnvironment(environment), "/images/json");
			return rows.map((row) => ({
				id: row.Id,
				tags: (row.RepoTags ?? []).filter((tag: string) => tag !== "<none>:<none>"),
				sizeBytes: row.Size,
				createdAt: isoSeconds(row.Created),
			}));
		},
		"image.inspect": async ({ environment, image }) => {
			const found = await this.#docker(
				await this.#dockerEnvironment(environment),
				`/images/${imagePath(image)}/json`,
			);
			return {
				id: found.Id,
				tags: found.RepoTags ?? [],
				digests: found.RepoDigests ?? [],
				createdAt: found.Created ?? null,
				sizeBytes: found.Size,
				platform: `${found.Os}/${found.Architecture}`,
				entrypoint: found.Config?.Entrypoint ?? null,
				command: found.Config?.Cmd ?? null,
				exposedPorts: Object.keys(found.Config?.ExposedPorts ?? {}),
				labels: found.Config?.Labels ?? {},
			};
		},
		"image.pull": async ({ environment, image }) => {
			const env = await this.#dockerEnvironment(environment);
			const before = await this.#docker(env, `/images/${imagePath(image)}/json`).catch(() => null);
			const after = await this.#pull(env, image);
			return { image, id: after.Id, changed: before?.Id !== after.Id };
		},
		"image.update-check": async ({ environment, image }) => {
			const env = await this.#dockerEnvironment(environment);
			const local = await this.#docker(env, `/images/${imagePath(image)}/json`);
			let remote: DockerJson;
			try {
				remote = await this.#docker(env, `/distribution/${imagePath(image)}/json`);
			} catch (error) {
				// Portainer adds a stored registry's credentials to pulls only, not to this look.
				if (
					!(error instanceof HttpFailure) ||
					!/credentials|authenticat|unauthori[sz]ed|denied/i.test(error.message)
				) {
					throw error;
				}
				throw portainerError(
					`${image}'s registry needs a sign-in, which Portainer uses for pulls only. image_pull says whether the image changed.`,
				);
			}
			const remoteDigest: string | null = remote?.Descriptor?.digest ?? null;
			const localDigests = ((local.RepoDigests ?? []) as string[]).map((digest) => digest.split("@")[1] ?? digest);
			return {
				image,
				localDigests,
				remoteDigest,
				updateAvailable: remoteDigest === null ? null : !localDigests.includes(remoteDigest),
			};
		},
		"image.delete": async ({ environment, image, force }) => {
			const rows = await this.#docker(await this.#dockerEnvironment(environment), `/images/${imagePath(image)}`, {
				method: "DELETE",
				query: { force: force === true ? 1 : undefined },
			});
			return { deleted: image, steps: rows ?? [] };
		},
		"image.prune": async ({ environment, allUnused }) => {
			const answer = await this.#docker(await this.#dockerEnvironment(environment), "/images/prune", {
				method: "POST",
				query: { filters: JSON.stringify({ dangling: [allUnused === true ? "false" : "true"] }) },
				timeoutMs: LONG_TIMEOUT_MS,
			});
			return { deleted: answer?.ImagesDeleted ?? [], reclaimedBytes: answer?.SpaceReclaimed ?? 0 };
		},

		"network.list": async ({ environment }) => {
			const rows: DockerJson[] = await this.#docker(await this.#dockerEnvironment(environment), "/networks");
			return rows.map(networkSummary);
		},
		"network.inspect": async ({ environment, network }) => {
			const found = await this.#docker(await this.#dockerEnvironment(environment), `/networks/${seg(network)}`);
			return {
				...networkSummary(found),
				subnets: ((found.IPAM?.Config ?? []) as DockerJson[]).map(({ Subnet, Gateway }) => ({
					subnet: Subnet ?? null,
					gateway: Gateway ?? null,
				})),
				labels: found.Labels ?? {},
				options: found.Options ?? {},
				containers: Object.entries((found.Containers ?? {}) as Record<string, DockerJson>).map(([id, one]) => ({
					id,
					name: one.Name,
					address: one.IPv4Address || null,
				})),
			};
		},
		"network.create": async ({ environment, name, driver, internal, attachable, ipv6, labels, options }) => {
			const made = await this.#docker(await this.#dockerEnvironment(environment), "/networks/create", {
				method: "POST",
				body: {
					Name: name,
					Driver: driver ?? "bridge",
					Internal: internal ?? false,
					Attachable: attachable ?? false,
					EnableIPv6: ipv6 ?? false,
					Labels: labels ?? {},
					Options: options ?? {},
				},
			});
			return { name, id: made.Id, warning: made.Warning || null };
		},
		"network.delete": async ({ environment, network }) => {
			await this.#docker(await this.#dockerEnvironment(environment), `/networks/${seg(network)}`, {
				method: "DELETE",
			});
			return { deleted: network };
		},

		"volume.list": async ({ environment }) => {
			const answer = await this.#docker(await this.#dockerEnvironment(environment), "/volumes");
			return ((answer?.Volumes ?? []) as DockerJson[]).map(volumeSummary);
		},
		"volume.inspect": async ({ environment, volume }) => {
			const env = await this.#dockerEnvironment(environment);
			const found = await this.#docker(env, `/volumes/${seg(volume)}`);
			const users: DockerJson[] = await this.#docker(env, "/containers/json", {
				query: { all: 1, filters: JSON.stringify({ volume: [found.Name] }) },
			});
			return {
				...volumeSummary(found),
				labels: found.Labels ?? {},
				options: found.Options ?? {},
				usedBy: users.map(containerName),
			};
		},
		"volume.create": async ({ environment, name, driver, labels, options }) =>
			volumeSummary(
				await this.#docker(await this.#dockerEnvironment(environment), "/volumes/create", {
					method: "POST",
					body: { Name: name, Driver: driver ?? "local", Labels: labels ?? {}, DriverOpts: options ?? {} },
				}),
			),
		"volume.delete": async ({ environment, volume, force }) => {
			await this.#docker(await this.#dockerEnvironment(environment), `/volumes/${seg(volume)}`, {
				method: "DELETE",
				query: { force: force === true ? 1 : undefined },
			});
			return { deleted: volume };
		},
		"volume.prune": async ({ environment, allUnused }) => {
			const answer = await this.#docker(await this.#dockerEnvironment(environment), "/volumes/prune", {
				method: "POST",
				query: { filters: allUnused === true ? JSON.stringify({ all: ["true"] }) : undefined },
				timeoutMs: LONG_TIMEOUT_MS,
			});
			return { deleted: answer?.VolumesDeleted ?? [], reclaimedBytes: answer?.SpaceReclaimed ?? 0 };
		},
	};

	async #switchStack(stack: DockerJson, verb: "start" | "stop"): Promise<unknown> {
		return this.#options.exclusive(stackKey(stack.EndpointId, stack.Name), async () => {
			await this.#json(`/api/stacks/${stack.Id}/${verb}`, {
				method: "POST",
				query: { endpointId: stack.EndpointId },
				timeoutMs: LONG_TIMEOUT_MS,
			});
			return stackSummary(await this.#deployed(Number(stack.Id)));
		});
	}
}

/** Finds a row by id (a number or its digits) or by exact name; a name several rows share is refused. */
function pick<T extends { readonly id: number; readonly name: string }>(
	rows: readonly T[],
	ref: string | number,
	what: string,
): T | undefined {
	if (typeof ref === "number") return rows.find((row) => row.id === ref);
	const named = rows.filter((row) => row.name === ref);
	if (named.length > 1) {
		throw portainerError(`Several ${what} are named "${ref}": use an id (${named.map((row) => row.id).join(", ")}).`);
	}
	return named[0] ?? (/^\d+$/.test(ref) ? rows.find((row) => row.id === Number(ref)) : undefined);
}

function stopTimeout(seconds: number | undefined): number {
	return ((seconds ?? 10) + 60) * 1000;
}

function containerName(row: DockerJson): string {
	return String(row.Names?.[0] ?? row.Id).replace(/^\//, "");
}

export function environmentSummary(raw: DockerJson): EnvironmentRow {
	const snapshot = raw.Snapshots?.[0];
	// An edge agent calls home: its heartbeat says whether it is up, not `Status`.
	const edge = raw.Type === 4 || raw.Type === 7;
	return {
		id: raw.Id,
		name: raw.Name,
		type: ENVIRONMENT_TYPES[raw.Type] ?? "unknown",
		docker: DOCKER_TYPES.has(raw.Type),
		status: (edge ? raw.Heartbeat === true : raw.Status === 1) ? "up" : "down",
		url: raw.URL || null,
		dockerVersion: snapshot?.DockerVersion ?? null,
		swarm: snapshot?.Swarm ?? false,
		containers: {
			total: snapshot?.ContainerCount ?? 0,
			running: snapshot?.RunningContainerCount ?? 0,
			stopped: snapshot?.StoppedContainerCount ?? 0,
			unhealthy: snapshot?.UnhealthyContainerCount ?? 0,
		},
		stacks: snapshot?.StackCount ?? 0,
		images: snapshot?.ImageCount ?? 0,
		volumes: snapshot?.VolumeCount ?? 0,
		snapshotAt: isoSeconds(snapshot?.Time),
	};
}

export function stackSummary(raw: DockerJson): StackRow {
	const failure = ((raw.DeploymentStatus ?? []) as DockerJson[]).findLast((step) => step.Message)?.Message;
	return {
		id: raw.Id,
		name: raw.Name,
		environmentId: raw.EndpointId,
		type: STACK_TYPES[raw.Type] ?? "unknown",
		status: STACK_STATUS[raw.Status] ?? "unknown",
		source: raw.GitConfig == null ? "file" : "git",
		repository: raw.GitConfig == null ? null : withoutCredentials(String(raw.GitConfig.URL ?? "")),
		variableNames: ((raw.Env ?? []) as DockerJson[]).map(({ name }) => String(name)),
		updatedAt: isoSeconds(raw.UpdateDate || raw.CreationDate),
		error: raw.Status === DEPLOY_FAILED ? (failure ?? null) : null,
	};
}

/** A repository address without the user name and password one may have put in it. */
function withoutCredentials(address: string): string {
	return address.replace(/^([a-z+]+:\/\/)[^/@]*@/i, "$1");
}

export function containerSummary(raw: DockerJson): ContainerRow {
	const labels = raw.Labels ?? {};
	const health = raw.Health?.Status ?? /\((healthy|unhealthy|health: starting)\)/.exec(raw.Status ?? "")?.[1];
	return {
		id: raw.Id,
		name: containerName(raw),
		image: raw.Image,
		state: raw.State,
		status: raw.Status,
		health: !health || health === "none" ? null : String(health).replace("health: ", ""),
		stack: labels["com.docker.compose.project"] ?? labels["com.docker.stack.namespace"] ?? null,
		service: labels["com.docker.compose.service"] ?? null,
		swarmService:
			labels["com.docker.swarm.service.name"] ??
			labels["com.docker.swarm.service.id"] ??
			labels["com.docker.swarm.task.id"] ??
			null,
		ports: [
			...new Set(
				((raw.Ports ?? []) as DockerJson[])
					.filter((port) => port.PublicPort)
					.map((port) => `${hostAddress(port.IP)}${port.PublicPort}:${port.PrivatePort}/${port.Type}`),
			),
		],
		portainer: isPortainer(raw),
		createdAt: isoSeconds(raw.Created),
	};
}

/** Portainer's own container or its agent's. */
function isPortainer({ IsPortainer, Labels: labels }: DockerJson): boolean {
	return IsPortainer === true || Boolean(labels?.["io.portainer.server"] || labels?.["io.portainer.agent"]);
}

/** The address a port is published on, before its number; nothing for every address. */
function hostAddress(ip: string | undefined): string {
	if (!ip || ip === "0.0.0.0" || ip === "::") return "";
	return ip.includes(":") ? `[${ip}]:` : `${ip}:`;
}

function mountsOf(full: DockerJson) {
	return ((full.Mounts ?? []) as DockerJson[]).map((mount) => ({
		type: mount.Type,
		source: mount.Type === "volume" ? mount.Name : mount.Source,
		destination: mount.Destination,
		readOnly: mount.RW === false,
	}));
}

function networkSummary(raw: DockerJson) {
	return {
		id: raw.Id,
		name: raw.Name,
		driver: raw.Driver,
		scope: raw.Scope,
		internal: raw.Internal ?? false,
		attachable: raw.Attachable ?? false,
	};
}

function volumeSummary(raw: DockerJson) {
	return { name: raw.Name, driver: raw.Driver, mountpoint: raw.Mountpoint, createdAt: raw.CreatedAt ?? null };
}

/** Sums a disk usage answer, in Docker's older shape or the newer one with totals of its own. */
export function diskUsage(raw: DockerJson) {
	const sum = (rows: DockerJson[], size: (row: DockerJson) => number) =>
		rows.reduce((total, row) => total + Math.max(0, size(row)), 0);
	const images: DockerJson[] = raw.Images ?? raw.ImageUsage?.Items ?? [];
	const containers: DockerJson[] = raw.Containers ?? raw.ContainerUsage?.Items ?? [];
	const volumes: DockerJson[] = raw.Volumes ?? raw.VolumeUsage?.Items ?? [];
	const cache: DockerJson[] = raw.BuildCache ?? raw.BuildCacheUsage?.Items ?? [];
	return {
		images: {
			count: raw.ImageUsage?.TotalCount ?? images.length,
			sizeBytes: raw.LayersSize ?? raw.ImageUsage?.TotalSize ?? sum(images, (row) => row.Size ?? 0),
			unused: images.filter((row) => !(row.Containers > 0)).length,
		},
		containers: {
			count: raw.ContainerUsage?.TotalCount ?? containers.length,
			sizeBytes: raw.ContainerUsage?.TotalSize ?? sum(containers, (row) => row.SizeRw ?? 0),
		},
		volumes: {
			count: raw.VolumeUsage?.TotalCount ?? volumes.length,
			sizeBytes: raw.VolumeUsage?.TotalSize ?? sum(volumes, (row) => row.UsageData?.Size ?? 0),
			unused: volumes.filter((row) => row.UsageData?.RefCount === 0).length,
		},
		buildCache: {
			count: raw.BuildCacheUsage?.TotalCount ?? cache.length,
			sizeBytes: raw.BuildCacheUsage?.TotalSize ?? sum(cache, (row) => row.Size ?? 0),
		},
	};
}

/** A container as a one-service Compose file; variables of its own become `${NAME}`, their values staying here. */
export function composeOf(full: DockerJson, image: DockerJson | null, name: string): string {
	const { Config: config = {}, HostConfig: host = {} } = full;
	const defaults = image?.Config ?? {};
	const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
	const environment = Object.fromEntries(
		ownEnv(config.Env, defaults.Env).map((entry) => [entry.split("=")[0]!, `\${${entry.split("=")[0]}}`]),
	);
	const ports = Object.entries((host.PortBindings ?? {}) as Record<string, DockerJson[] | null>).flatMap(
		([target, bindings]) =>
			(bindings ?? []).map(({ HostIp, HostPort }) =>
				[HostIp?.includes(":") ? `[${HostIp}]` : HostIp, HostPort, target.replace(/\/tcp$/, "")]
					.filter((part) => part)
					.join(":"),
			),
	);
	const mounts = mountsOf(full);
	const volumes = mounts
		.filter((mount) => mount.type === "volume" || mount.type === "bind")
		.map((mount) => `${mount.source}:${mount.destination}${mount.readOnly ? ":ro" : ""}`);
	const mode = String(host.NetworkMode ?? "default");
	const builtIn = /^(default|bridge|host|none|container:.*)$/.test(mode);
	const shortId = String(full.Id ?? "").slice(0, 12);
	const networks = Object.fromEntries(
		Object.entries((builtIn ? {} : (full.NetworkSettings?.Networks ?? {})) as Record<string, DockerJson>).map(
			([network, settings]) => {
				const aliases = ((settings.Aliases ?? []) as string[]).filter((alias) => alias !== shortId);
				return [
					network,
					{
						ipv4_address: settings.IPAMConfig?.IPv4Address || undefined,
						ipv6_address: settings.IPAMConfig?.IPv6Address || undefined,
						aliases: aliases.length > 0 ? aliases : undefined,
					},
				];
			},
		),
	);
	// Compose writes its own labels again.
	const labels = Object.fromEntries(
		Object.entries((config.Labels ?? {}) as Record<string, string>)
			.filter(([key, value]) => !key.startsWith("com.docker.compose.") && defaults.Labels?.[key] !== value)
			.map(([key, value]) => [key, value.replaceAll("$", "$$$$")]),
	);
	const filled = <T extends object>(map: T) => (Object.keys(map).length > 0 ? map : undefined);
	const named = mounts.filter((mount) => mount.type === "volume").map((mount) => String(mount.source));
	const some = <T>(list: readonly T[]) => (list.length > 0 ? list : undefined);
	const external = (names: readonly string[]) =>
		names.length > 0 ? Object.fromEntries(names.map((one) => [one, { external: true }])) : undefined;
	const restart = host.RestartPolicy?.Name;
	// Compose would replace a lone `$NAME` in an argument.
	const literal = (args: string[] | null | undefined) => args?.map((arg) => arg.replaceAll("$", "$$$$"));
	return toYaml({
		services: {
			[name]: {
				image: config.Image,
				container_name: name,
				hostname: config.Hostname && config.Hostname !== shortId ? config.Hostname : undefined,
				mac_address: config.MacAddress || undefined,
				entrypoint: same(config.Entrypoint, defaults.Entrypoint) ? undefined : literal(config.Entrypoint),
				command: same(config.Cmd, defaults.Cmd) ? undefined : literal(config.Cmd),
				user: same(config.User, defaults.User) ? undefined : config.User || undefined,
				environment: filled(environment),
				labels: filled(labels),
				ports: some(ports),
				volumes: some(volumes),
				networks: filled(networks),
				network_mode: builtIn && !/^(default|bridge)$/.test(mode) ? mode : undefined,
				restart: restart && restart !== "no" ? restart : undefined,
				privileged: host.Privileged ? true : undefined,
				cap_add: some(host.CapAdd ?? []),
				devices: some(
					((host.Devices ?? []) as DockerJson[]).map((one) => `${one.PathOnHost}:${one.PathInContainer}`),
				),
				mem_limit: host.Memory ? host.Memory : undefined,
			},
		},
		volumes: external(named),
		networks: external(Object.keys(networks)),
	});
}
