// Pure helpers over Docker's API shapes: image references, log and exec streams, environment names, and the create body
// that rebuilds a container on another image. No I/O.

import { isDeepStrictEqual } from "node:util";
import type { ContainerStats, LogLine } from "./rows.ts";

// biome-ignore lint/suspicious/noExplicitAny: Docker's inspect answers are read field by field, defensively.
export type DockerJson = Record<string, any>;

/** A `stats` answer in the numbers people compare, as `docker stats` works them out. */
export function statsOf(stats: DockerJson): Omit<ContainerStats, "container" | "id"> {
	const { cpu_stats: cpu = {}, precpu_stats: before = {}, memory_stats: memory = {} } = stats;
	const cores = cpu.online_cpus || cpu.cpu_usage?.percpu_usage?.length || null;
	const used = (cpu.cpu_usage?.total_usage ?? 0) - (before.cpu_usage?.total_usage ?? 0);
	const passed = (cpu.system_cpu_usage ?? 0) - (before.system_cpu_usage ?? 0);
	// The first sample after a start has nothing before it to compare with.
	const comparable = before.system_cpu_usage > 0 && passed > 0 && cores !== null;
	const cache = memory.stats?.inactive_file ?? memory.stats?.total_inactive_file ?? 0;
	const sum = (rows: DockerJson[], field: string) => rows.reduce((all, row) => all + (Number(row[field]) || 0), 0);
	const networks: DockerJson[] = Object.values(stats.networks ?? {});
	const disk: DockerJson[] = stats.blkio_stats?.io_service_bytes_recursive ?? [];
	const op = (name: string) => disk.filter((row) => String(row.op).toLowerCase() === name);
	return {
		cpuPercent: comparable ? Math.round((used / passed) * cores * 1000) / 10 : null,
		cores,
		memoryBytes: memory.usage === undefined ? null : Math.max(0, memory.usage - cache),
		memoryLimitBytes: memory.limit ?? null,
		receivedBytes: sum(networks, "rx_bytes"),
		sentBytes: sum(networks, "tx_bytes"),
		readBytes: sum(op("read"), "value"),
		writtenBytes: sum(op("write"), "value"),
		processes: stats.pids_stats?.current ?? null,
	};
}

export interface ImageReference {
	/** What `images/create` takes as `fromImage`. */
	readonly name: string;
	/** The tag, or the digest of a pinned reference. */
	readonly tag: string;
	/** The registry's host, `docker.io` for a bare name. */
	readonly registry: string;
	readonly pinned: boolean;
}

/** Reads an image reference; `undefined` for a bare image id, which no registry can pull. */
export function parseImage(reference: string): ImageReference | undefined {
	const text = reference.trim();
	if (text === "" || /\s/.test(text) || /^(sha256:)?[a-f0-9]{64}$/.test(text)) return undefined;
	const at = text.indexOf("@");
	const beforeDigest = at === -1 ? text : text.slice(0, at);
	const first = beforeDigest.split("/")[0]!;
	const hosted = beforeDigest.includes("/") && (/[.:]/.test(first) || first === "localhost");
	const registry = hosted ? first : "docker.io";
	const colon = beforeDigest.lastIndexOf(":");
	const tagged = colon > beforeDigest.lastIndexOf("/");
	const name = tagged ? beforeDigest.slice(0, colon) : beforeDigest;
	if (name === "") return undefined;
	if (at !== -1) return { name, tag: text.slice(at + 1), registry, pinned: true };
	return { name, tag: tagged ? beforeDigest.slice(colon + 1) : "latest", registry, pinned: false };
}

export interface StreamPart {
	readonly stream: "stdout" | "stderr";
	readonly text: string;
}

/** Splits Docker's multiplexed stream into its parts; a TTY's stream is one plain stdout. */
export function demultiplex(bytes: Buffer, tty: boolean): StreamPart[] {
	if (tty) return bytes.byteLength === 0 ? [] : [{ stream: "stdout", text: bytes.toString("utf8") }];
	// A character may straddle two frames of its stream: join each run of one stream's bytes before decoding.
	const runs: { stream: StreamPart["stream"]; chunks: Buffer[] }[] = [];
	let offset = 0;
	while (offset + 8 <= bytes.byteLength) {
		const length = bytes.readUInt32BE(offset + 4);
		const stream = bytes[offset] === 2 ? "stderr" : "stdout";
		const chunk = bytes.subarray(offset + 8, offset + 8 + length);
		const last = runs.at(-1);
		if (last?.stream === stream) last.chunks.push(chunk);
		else runs.push({ stream, chunks: [chunk] });
		offset += 8 + length;
	}
	return runs.map(({ stream, chunks }) => ({ stream, text: Buffer.concat(chunks).toString("utf8") }));
}

const LOG_LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) ?(.*)$/;

/**
 * Reads log bytes requested with timestamps; a line without one belongs to the line before it. Bytes `cut` off in the
 * middle of a line end with the last whole one, unless there is no other.
 */
export function parseLogs(bytes: Buffer, tty: boolean, cut = false): LogLine[] {
	const lines: { time: string; stream: LogLine["stream"]; text: string }[] = [];
	const parts = demultiplex(bytes, tty);
	const last = parts.at(-1);
	const whole = last === undefined ? -1 : last.text.lastIndexOf("\n");
	if (cut && last !== undefined && (whole !== -1 || parts.length > 1)) {
		parts.splice(-1, 1, { stream: last.stream, text: last.text.slice(0, whole + 1) });
	}
	for (const { stream, text } of parts) {
		for (const raw of text.split("\n")) {
			const line = raw.replace(/\r$/, "");
			if (line === "") continue;
			const match = LOG_LINE.exec(line);
			if (match !== null) lines.push({ time: match[1]!, stream, text: match[2]! });
			else if (lines.length > 0) lines.at(-1)!.text += `\n${line}`;
		}
	}
	// stdout and stderr arrive interleaved by frame; their timestamps give the order. Equal ones keep theirs.
	return lines.sort((a, b) => compareNanos(nanosOf(a.time), nanosOf(b.time)));
}

function compareNanos(a: bigint, b: bigint): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

const BILLION = 1_000_000_000n;

function nanosOf(time: string): bigint {
	const fraction = /\.(\d+)Z$/.exec(time)?.[1] ?? "";
	const seconds = BigInt(Math.floor(Date.parse(time.replace(/\.\d+Z$/, "Z")) / 1000));
	return seconds * BILLION + BigInt(fraction.padEnd(9, "0").slice(0, 9));
}

/** The `since` that reads on right after `lines`: Docker's is inclusive, so a nanosecond past the last one. */
export function nextSince(lines: readonly LogLine[]): string | null {
	const last = lines.at(-1);
	if (last === undefined) return null;
	const nanos = nanosOf(last.time) + 1n;
	return `${nanos / BILLION}.${String(nanos % BILLION).padStart(9, "0")}`;
}

/** The names of `NAME=value` entries, never their values. */
export function envNames(env: unknown): string[] {
	return Array.isArray(env) ? env.map((entry) => String(entry).split("=")[0]!) : [];
}

/** A container's own variables: those its image doesn't set the same way. */
export function ownEnv(env: unknown, imageEnv: unknown): string[] {
	const inherited = new Set(Array.isArray(imageEnv) ? imageEnv.map(String) : []);
	return Array.isArray(env) ? env.map(String).filter((entry) => !inherited.has(entry)) : [];
}

function without(own: unknown, inherited: unknown): DockerJson | undefined {
	const from = (inherited ?? {}) as DockerJson;
	const left = Object.entries((own ?? {}) as DockerJson).filter(
		([key, value]) => !(key in from && isDeepStrictEqual(from[key], value)),
	);
	return left.length === 0 ? undefined : Object.fromEntries(left);
}

const INHERITED_FIELDS = ["User", "WorkingDir", "StopSignal", "Healthcheck", "Shell", "OnBuild"] as const;

export interface Rebuild {
	readonly body: DockerJson;
	/** Networks to connect after the create, which older engines limit to one. */
	readonly networks: readonly { readonly name: string; readonly endpoint: DockerJson }[];
}

/**
 * The create body that makes container `old` again on `image`: its own configuration without what it only inherited from
 * its old image `oldImage`, so the new image's defaults apply, with its volumes (anonymous ones too) and its networks.
 */
export function rebuildBody(old: DockerJson, oldImage: DockerJson | null, image: string): Rebuild {
	const defaults: DockerJson = oldImage?.Config ?? {};
	const config: DockerJson = { ...old.Config, Image: image };
	for (const field of INHERITED_FIELDS) {
		if (isDeepStrictEqual(config[field] ?? null, defaults[field] ?? null)) delete config[field];
	}
	// An image's Cmd applies only while its Entrypoint does: one inherited from the other image goes only with it.
	if (isDeepStrictEqual(config.Entrypoint ?? null, defaults.Entrypoint ?? null)) {
		delete config.Entrypoint;
		if (isDeepStrictEqual(config.Cmd ?? null, defaults.Cmd ?? null)) delete config.Cmd;
	}
	config.Env = ownEnv(config.Env, defaults.Env);
	config.Labels = without(config.Labels, defaults.Labels) ?? {};
	for (const field of ["ExposedPorts", "Volumes"] as const) {
		const own = without(config[field], defaults[field]);
		if (own === undefined) delete config[field];
		else config[field] = own;
	}
	// Docker's own default host name is the old container's id.
	if (typeof old.Id === "string" && config.Hostname === old.Id.slice(0, 12)) delete config.Hostname;

	const host: DockerJson = { ...old.HostConfig };
	const binds: string[] = [...(host.Binds ?? [])];
	const placed = new Set([
		...binds.map((bind) => bind.split(":")[1]),
		...((host.Mounts ?? []) as DockerJson[]).map((mount) => mount.Target),
	]);
	if (!host.VolumesFrom?.length) {
		for (const mount of (old.Mounts ?? []) as DockerJson[]) {
			if (mount.Type !== "volume" || !mount.Name || placed.has(mount.Destination)) continue;
			binds.push(`${mount.Name}:${mount.Destination}${mount.RW === false ? ":ro" : ""}`);
		}
	}
	host.Binds = binds;

	const mode = String(host.NetworkMode ?? "default");
	if (mode.startsWith("container:")) {
		delete config.Hostname;
		delete config.ExposedPorts;
	}
	if (/^(host|none|container:.*)$/.test(mode)) return { body: { ...config, HostConfig: host }, networks: [] };

	const shortId = typeof old.Id === "string" ? old.Id.slice(0, 12) : "";
	const attached = Object.entries((old.NetworkSettings?.Networks ?? {}) as Record<string, DockerJson>).map(
		([name, settings]) => ({ name, endpoint: endpointSettings(settings, shortId) }),
	);
	const primary =
		attached.find(({ name }) => name === mode || (mode === "default" && name === "bridge")) ?? attached[0];
	const body: DockerJson = { ...config, HostConfig: host };
	// Docker reports `Config.MacAddress` only for an address someone chose. Newer engines take it from the network alone.
	if (primary !== undefined && config.MacAddress) primary.endpoint.MacAddress = config.MacAddress;
	if (primary !== undefined) body.NetworkingConfig = { EndpointsConfig: { [primary.name]: primary.endpoint } };
	return { body, networks: attached.filter((network) => network !== primary) };
}

/** A network attachment as configured, without what Docker assigned to the old container. */
function endpointSettings(settings: DockerJson, shortId: string): DockerJson {
	const kept: DockerJson = {};
	for (const field of ["IPAMConfig", "Links", "DriverOpts", "GwPriority"] as const) {
		if (settings[field] != null && settings[field] !== 0) kept[field] = settings[field];
	}
	const aliases = ((settings.Aliases ?? []) as string[]).filter((alias) => alias !== shortId);
	if (aliases.length > 0) kept.Aliases = aliases;
	return kept;
}

/** Writes `value` as block YAML; strings are double-quoted JSON, which YAML reads the same. */
export function toYaml(value: unknown, indent = 0): string {
	const pad = "  ".repeat(indent);
	if (Array.isArray(value)) {
		if (value.length === 0) return " []\n";
		return `\n${value.map((item) => `${pad}- ${JSON.stringify(item)}\n`).join("")}`;
	}
	if (typeof value === "object" && value !== null) {
		const entries = Object.entries(value).filter(([, item]) => item !== undefined);
		if (entries.length === 0) return " {}\n";
		const lines = entries.map(([key, item]) => {
			const name = /^[A-Za-z_][\w.-]*$/.test(key) ? key : JSON.stringify(key);
			return `${pad}${name}:${toYaml(item, indent + 1)}`;
		});
		return indent === 0 ? lines.join("") : `\n${lines.join("")}`;
	}
	return ` ${JSON.stringify(value)}\n`;
}
