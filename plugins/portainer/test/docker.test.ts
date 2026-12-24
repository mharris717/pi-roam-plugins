import assert from "node:assert/strict";
import { it } from "node:test";
import { failureText } from "../client.ts";
import { normaliseUrl } from "../contract.ts";
import { demultiplex, nextSince, parseImage, parseLogs, rebuildBody, statsOf } from "../docker.ts";
import { composeOf, containerSummary, diskUsage, environmentSummary, stackSummary } from "../engine.ts";
import { frame } from "./fake-portainer.ts";

it("normalises Portainer addresses and refuses ones that carry secrets", () => {
	assert.equal(normaliseUrl(" portainer.lan "), "https://portainer.lan:9443");
	assert.equal(normaliseUrl("portainer.lan:443"), "https://portainer.lan");
	assert.equal(normaliseUrl("http://portainer.lan:9000/"), "http://portainer.lan:9000");
	assert.equal(normaliseUrl("https://lan.example/portainer/api/"), "https://lan.example/portainer");
	for (const bad of ["", "ftp://portainer.lan", "https://user:pw@portainer.lan", "https://portainer.lan/?token=1"]) {
		assert.throws(() => normaliseUrl(bad), /address/i, bad);
	}
});

it("reads image references", () => {
	assert.deepEqual(parseImage("nginx"), { name: "nginx", tag: "latest", registry: "docker.io", pinned: false });
	assert.equal(parseImage("localhost:5000/app:v2")?.registry, "localhost:5000");
	assert.equal(parseImage("localhost:5000/app")?.tag, "latest");
	assert.equal(parseImage(`ghcr.io/a/b@sha256:${"0".repeat(64)}`)?.pinned, true);
	assert.equal(parseImage(`sha256:${"0".repeat(64)}`), undefined, "an id has no registry");
});

it("puts interleaved log streams in time order and says where to read on", () => {
	const bytes = Buffer.concat([
		frame(1, "2026-12-23T10:00:02.000000002Z second\n"),
		frame(2, "2026-12-23T10:00:01.999999999Z first\n"),
	]);
	const lines = parseLogs(bytes, false);
	assert.deepEqual(
		lines.map(({ stream, text }) => `${stream} ${text}`),
		["stderr first", "stdout second"],
	);
	const seconds = Date.parse("2026-12-23T10:00:02Z") / 1000;
	assert.equal(nextSince(lines), `${seconds}.000000003`, "one nanosecond past the last line");
	assert.equal(nextSince([]), null);
});

it("joins a character that two frames split", () => {
	const euro = Buffer.from("€");
	const half = (part: Buffer) => {
		const head = Buffer.alloc(8);
		head[0] = 1;
		head.writeUInt32BE(part.length, 4);
		return Buffer.concat([head, part]);
	};
	const parts = demultiplex(Buffer.concat([half(euro.subarray(0, 1)), half(euro.subarray(1))]), false);
	assert.equal(parts.map(({ text }) => text).join(""), "€");
});

const OLD = {
	Id: "0123456789abcdef",
	Name: "/app",
	Config: {
		Hostname: "0123456789ab",
		Image: "app:1",
		Env: ["PATH=/bin", "VERSION=1", "OWN=mine"],
		Labels: { version: "1", keep: "me" },
		Cmd: ["serve"],
		Entrypoint: ["/entry"],
		User: "app",
	},
	HostConfig: { NetworkMode: "front", Binds: ["/srv:/srv:ro"], RestartPolicy: { Name: "always" } },
	Mounts: [
		{ Type: "bind", Source: "/srv", Destination: "/srv", RW: false },
		{ Type: "volume", Name: "anonymous", Destination: "/data", RW: true },
	],
	NetworkSettings: {
		Networks: {
			back: { Aliases: ["db"], IPAddress: "10.0.0.2" },
			front: { IPAMConfig: { IPv4Address: "10.1.0.9" }, Aliases: ["web", "0123456789ab"], MacAddress: "aa" },
		},
	},
};
const OLD_IMAGE = {
	Config: {
		Env: ["PATH=/bin", "VERSION=1"],
		Labels: { version: "1" },
		Cmd: ["serve"],
		Entrypoint: ["/entry"],
		User: "app",
	},
};

it("rebuilds a container's own configuration and leaves the old image's defaults behind", () => {
	const { body, networks } = rebuildBody(OLD, OLD_IMAGE, "app:2");
	assert.equal(body.Image, "app:2");
	assert.deepEqual(body.Env, ["OWN=mine"]);
	assert.deepEqual(body.Labels, { keep: "me" });
	for (const inherited of ["Cmd", "Entrypoint", "User", "Hostname"]) assert.ok(!(inherited in body), inherited);
	assert.deepEqual(body.HostConfig.Binds, ["/srv:/srv:ro", "anonymous:/data"], "the anonymous volume goes along");
	assert.deepEqual(body.NetworkingConfig.EndpointsConfig, {
		front: { IPAMConfig: { IPv4Address: "10.1.0.9" }, Aliases: ["web"] },
	});
	assert.deepEqual(networks, [{ name: "back", endpoint: { Aliases: ["db"] } }]);
});

it("keeps a command of the container's own", () => {
	const { body } = rebuildBody({ ...OLD, Config: { ...OLD.Config, Cmd: ["other"] } }, OLD_IMAGE, "app:2");
	assert.deepEqual(body.Cmd, ["other"]);
});

it("exports a container as a Compose service without the values of its variables", () => {
	const text = composeOf({ ...OLD, Config: { ...OLD.Config, Cmd: ["echo", "$HOME"] } }, OLD_IMAGE, "app");
	assert.match(text, /OWN: "\$\{OWN\}"/);
	assert.doesNotMatch(text, /mine|VERSION/);
	assert.match(text, /- "\$\$HOME"/, "Compose would replace a lone $HOME");
	assert.match(text, /- "\/srv:\/srv:ro"/);
	assert.match(text, /anonymous:\n {4}external: true/);
});

it("summarises stacks without their variables' values or a repository's password", () => {
	const summary = stackSummary({
		Id: 1,
		Name: "s",
		Status: 4,
		Env: [{ name: "A", value: "secret" }],
		GitConfig: { URL: "https://bob:secret@git.example/r" },
		DeploymentStatus: [{ Status: 3 }, { Status: 4, Message: "no such image" }],
	});
	assert.doesNotMatch(JSON.stringify(summary), /secret/);
	assert.deepEqual(summary.variableNames, ["A"]);
	assert.equal(summary.repository, "https://git.example/r");
	assert.equal(summary.error, "no such image");
});

it("takes an edge environment's state from its heartbeat", () => {
	assert.equal(environmentSummary({ Id: 1, Name: "e", Type: 4, Status: 1, Heartbeat: false }).status, "down");
	assert.equal(environmentSummary({ Id: 1, Name: "e", Type: 1, Status: 1 }).status, "up");
});

it("works out what a container uses as `docker stats` does", () => {
	const cpu = (total: number, system: number) => ({ cpu_usage: { total_usage: total }, system_cpu_usage: system });
	const sample = {
		cpu_stats: { ...cpu(300, 2000), online_cpus: 4 },
		precpu_stats: cpu(100, 1000),
		memory_stats: { usage: 500, limit: 1000, stats: { inactive_file: 200 } },
		networks: { eth0: { rx_bytes: 5, tx_bytes: 1 }, eth1: { rx_bytes: 7, tx_bytes: 2 } },
		blkio_stats: {
			io_service_bytes_recursive: [
				{ op: "read", value: 3 },
				{ op: "Write", value: 4 },
			],
		},
		pids_stats: { current: 6 },
	};
	assert.deepEqual(statsOf(sample), {
		cpuPercent: 80,
		cores: 4,
		memoryBytes: 300,
		memoryLimitBytes: 1000,
		receivedBytes: 12,
		sentBytes: 3,
		readBytes: 3,
		writtenBytes: 4,
		processes: 6,
	});
	assert.equal(statsOf({ ...sample, precpu_stats: {} }).cpuPercent, null, "nothing to compare with yet");
	assert.equal(statsOf({}).memoryBytes, null);
});

it("keeps a chosen MAC address and leaves an assigned one behind", () => {
	const old = {
		HostConfig: { NetworkMode: "front" },
		NetworkSettings: { Networks: { front: { MacAddress: "02:42:ac:1e:00:99" } } },
	};
	const endpointOf = (Config: object) =>
		rebuildBody({ ...old, Config }, null, "app:2").body.NetworkingConfig.EndpointsConfig.front;
	assert.deepEqual(endpointOf({ MacAddress: "02:42:ac:1e:00:99" }), { MacAddress: "02:42:ac:1e:00:99" });
	assert.deepEqual(endpointOf({}), {});
});

it("ends cut-off logs with the last whole line", () => {
	const bytes = Buffer.from("2026-12-23T10:00:01Z one\n2026-12-23T10:00:02Z tw");
	assert.deepEqual(
		parseLogs(bytes, true, true).map(({ text }) => text),
		["one"],
	);
	assert.equal(parseLogs(bytes, true).length, 2);
	assert.equal(parseLogs(Buffer.from("2026-12-23T10:00:01Z on"), true, true).length, 1, "never nothing at all");
});

it("names what a container row leaves open or can't do", () => {
	const row = (raw: object) => containerSummary({ Id: "a", Names: ["/a"], ...raw });
	const port = { PublicPort: 80, PrivatePort: 8080, Type: "tcp" };
	const Ports = [
		{ ...port, IP: "127.0.0.1" },
		{ ...port, IP: "0.0.0.0" },
		{ ...port, IP: "::" },
		{ ...port, IP: "::1" },
	];
	assert.deepEqual(row({ Ports }).ports, ["127.0.0.1:80:8080/tcp", "80:8080/tcp", "[::1]:80:8080/tcp"]);
	assert.equal(row({ Labels: { "io.portainer.agent": "true" } }).portainer, true);
	assert.equal(row({ Labels: { "com.docker.swarm.service.name": "svc" } }).swarmService, "svc");
	assert.equal(row({}).swarmService, null);
});

it("reads disk usage in both of Docker's shapes", () => {
	const before = diskUsage({
		LayersSize: 10,
		Images: [{ Containers: 0, Size: 10 }],
		Volumes: [{ UsageData: { Size: 5, RefCount: 0 } }],
	});
	assert.deepEqual([before.images.sizeBytes, before.images.unused, before.volumes.sizeBytes], [10, 1, 5]);
	const now = diskUsage({ ImageUsage: { TotalCount: 3, TotalSize: 20 } });
	assert.deepEqual([now.images.count, now.images.sizeBytes], [3, 20]);
});

it("words failures for the person who has to act on them", () => {
	const said = (status: number, body: unknown) => failureText({ status, body: Buffer.from(JSON.stringify(body)) });
	assert.match(said(401, { message: "Invalid JWT token" }), /refused the API key/);
	assert.match(said(403, { message: "Access denied to resource" }), /user may not do that/);
	assert.equal(said(403, { message: "network has active endpoints" }), "network has active endpoints");
	assert.match(said(502, "<html>"), /status 502/);
});
