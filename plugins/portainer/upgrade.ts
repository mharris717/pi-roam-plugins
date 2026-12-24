// Recreates a container on a freshly pulled image. The old container stays, renamed and stopped, until the new one has
// proven it runs; any failure on the way removes the new one and puts the old one back under its name.

import { portainerError } from "./contract.ts";
import { type DockerJson, rebuildBody } from "./docker.ts";

/** The Docker calls an upgrade makes, on one environment. */
export interface UpgradeDocker {
	inspect(container: string): Promise<DockerJson>;
	inspectImage(image: string): Promise<DockerJson | null>;
	create(name: string, body: DockerJson): Promise<string>;
	connect(network: string, container: string, endpoint: DockerJson): Promise<void>;
	rename(container: string, name: string): Promise<void>;
	start(container: string): Promise<void>;
	stop(container: string, timeout: number | undefined): Promise<void>;
	remove(container: string): Promise<void>;
	sleep(ms: number): Promise<void>;
}

export interface UpgradeOutcome {
	readonly container: string;
	readonly id: string;
	readonly status: "upgraded" | "rolled-back";
	readonly previousId: string;
	readonly running: boolean;
	readonly health: string | null;
	/** Why the new container was given up; `null` after an upgrade. */
	readonly reason: string | null;
}

/** An upgrade whose old container couldn't be put back: a person has to look. */
export class RollbackFailure extends Error {}

/** How long a container without a health check must stay up to count as started. */
const SETTLED_MS = 5_000;
const POLL_MS = 1_000;

function words(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The longest wait for a health check nobody gave a wait for. */
const MAX_HEALTH_WAIT_MS = 10 * 60_000;

/** How long Docker takes at most to call a container unhealthy, by its health check `check` (times in nanoseconds). */
export function healthWaitMs(check: DockerJson | null | undefined): number {
	const ms = (value: unknown, otherwise: number) => (Number(value) > 0 ? Number(value) / 1e6 : otherwise);
	const round = ms(check?.Interval, 30_000) + ms(check?.Timeout, 30_000);
	const longest = ms(check?.StartPeriod, 0) + (check?.Retries || 3) * round;
	return Math.min(MAX_HEALTH_WAIT_MS, longest + 5_000);
}

/**
 * Waits until container `id` counts as started, or throws why it doesn't; answers its health. A health check has to
 * pass: within `limitMs`, or the time it allows itself.
 */
async function proveStarted(docker: UpgradeDocker, id: string, limitMs: number | undefined): Promise<string | null> {
	let waited = 0;
	for (;;) {
		const { State: state = {}, RestartCount: restarts = 0, Config: config = {} } = await docker.inspect(id);
		const health: string | null = state.Health?.Status ?? null;
		if (state.Restarting === true || restarts > 0 || state.Running !== true) {
			const why = state.Error ? `: ${state.Error}` : "";
			throw new Error(`the new container stopped with exit code ${state.ExitCode ?? "unknown"}${why}`);
		}
		if (health === "unhealthy") throw new Error("the new container's health check failed");
		if (health === "healthy") return health;
		if (health === null || health === "none") {
			if (waited >= Math.min(SETTLED_MS, limitMs ?? SETTLED_MS)) return null;
		} else {
			const allowed = limitMs ?? healthWaitMs(config.Healthcheck);
			if (waited >= allowed) {
				throw new Error(`the new container's health check hadn't passed after ${Math.round(allowed / 1000)} s`);
			}
		}
		await docker.sleep(POLL_MS);
		waited += POLL_MS;
	}
}

/** Refuses a container that couldn't be put back, before anything is pulled or changed. */
export function refuseIrreplaceable(old: DockerJson): void {
	const name = String(old.Name ?? "").replace(/^\//, "");
	if (old.HostConfig?.AutoRemove === true) {
		throw portainerError(
			`${name} removes itself when it stops (--rm), so it can't be put back. Recreate it by hand.`,
		);
	}
	if (old.State?.Paused === true) throw portainerError(`${name} is paused. Resume it before upgrading.`);
}

const PARKED = "-before-upgrade-";

/** The name a container had before an upgrade parked it; any other name as it is. */
export function unparked(name: string): string {
	return name.replace(new RegExp(`${PARKED}[0-9a-f]+$`), "");
}

export async function recreate(
	docker: UpgradeDocker,
	old: DockerJson,
	image: string,
	options: { readonly timeout?: number | undefined; readonly waitMs: number | undefined; readonly suffix: string },
): Promise<UpgradeOutcome> {
	const name = String(old.Name ?? "").replace(/^\//, "");
	const oldId = String(old.Id);
	const wasRunning = old.State?.Running === true;
	refuseIrreplaceable(old);
	const { body, networks } = rebuildBody(old, await docker.inspectImage(String(old.Image)), image);
	const parked = `${name}${PARKED}${options.suffix}`;

	let newId: string | undefined;
	let stopped = false;
	await docker.rename(oldId, parked);
	try {
		newId = await docker.create(name, body);
		for (const network of networks) await docker.connect(network.name, newId, network.endpoint);
		let health: string | null = null;
		if (wasRunning) {
			stopped = true;
			await docker.stop(oldId, options.timeout);
			await docker.start(newId);
			health = await proveStarted(docker, newId, options.waitMs);
		}
		const id = newId;
		// The upgrade stands; an old container that won't go is only litter, named for what it is.
		const left = await docker.remove(oldId).then(
			() => null,
			(error) => `The new container runs, but the old one stays as ${parked}: ${words(error)}`,
		);
		return { container: name, id, status: "upgraded", previousId: oldId, running: wasRunning, health, reason: left };
	} catch (error) {
		const reason = words(error);
		try {
			if (newId !== undefined) await docker.remove(newId);
			await docker.rename(oldId, name);
			if (stopped) await docker.start(oldId);
		} catch (failure) {
			throw new RollbackFailure(
				`Upgrading ${name} failed (${reason}), and putting the old container back failed too (${words(failure)}). ` +
					`The old container is ${oldId.slice(0, 12)}, named ${parked} or ${name}. Start it by hand.`,
			);
		}
		return {
			container: name,
			id: oldId,
			status: "rolled-back",
			previousId: oldId,
			running: wasRunning,
			health: null,
			reason,
		};
	}
}
