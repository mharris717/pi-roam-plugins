// A small Portainer over HTTP for the tests: one Docker environment, a Kubernetes one, two stacks and four containers,
// with the answers' shapes taken from Portainer 2.45. It logs each request, and `fail` makes the next match fail.

import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { DockerJson } from "../docker.ts";

export const KEY = "ptr_test-key";
export const SECRET = "hunter2";

export interface Seen {
	readonly method: string;
	readonly path: string;
	readonly query: URLSearchParams;
	readonly key: string | undefined;
	readonly body: DockerJson;
}

export interface FakePortainer {
	readonly url: string;
	readonly seen: Seen[];
	/** Answers requests matching `method path` with this from now on. */
	readonly answers: Map<string, { readonly status: number; readonly body: unknown }>;
	/** The bodies of containers made with `containers/create`. */
	readonly made: DockerJson[];
	/** Whether a container made here stops at once. */
	crashing: boolean;
	close(): Promise<void>;
}

async function bodyOf(request: IncomingMessage): Promise<DockerJson | undefined> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	const text = Buffer.concat(chunks).toString("utf8");
	return text === "" ? undefined : JSON.parse(text);
}

/** One multiplexed log frame. */
export function frame(stream: 1 | 2, text: string): Buffer {
	const payload = Buffer.from(text);
	const head = Buffer.alloc(8);
	head[0] = stream;
	head.writeUInt32BE(payload.length, 4);
	return Buffer.concat([head, payload]);
}

const id = (letter: string) => letter.repeat(64);

export async function fakePortainer(): Promise<FakePortainer> {
	const seen: Seen[] = [];
	const answers: FakePortainer["answers"] = new Map();
	const made: DockerJson[] = [];
	const stacks = new Map<number, DockerJson>([
		[
			1,
			{
				Id: 1,
				Name: "blog",
				Type: 2,
				EndpointId: 1,
				Status: 1,
				Env: [{ name: "DB_PASSWORD", value: SECRET }],
				GitConfig: null,
				CreationDate: 1_800_000_000,
			},
		],
		[
			2,
			{
				Id: 2,
				Name: "infra",
				Type: 2,
				EndpointId: 1,
				Status: 1,
				Env: [],
				GitConfig: {
					URL: `https://bob:${SECRET}@git.example/infra`,
					ReferenceName: "refs/heads/main",
					Authentication: { Username: "bob", Password: "" },
				},
			},
		],
	]);
	const container = (letter: string, name: string, image: string, more: object = {}) => ({
		Id: id(letter),
		Names: [`/${name}`],
		Image: image,
		State: "running",
		Status: "Up 2 hours",
		Labels: {},
		Ports: [],
		HostConfig: { NetworkMode: "bridge" },
		...more,
	});
	const rows: DockerJson[] = [
		container("a", "proxy", "nginx:1", { Ports: [{ PublicPort: 80, PrivatePort: 80, Type: "tcp" }] }),
		container("b", "blog-web-1", "blog:1", { Labels: { "com.docker.compose.project": "blog" } }),
		container("d", "svc.1.abc", "svc:1", { Labels: { "com.docker.swarm.service.name": "svc" } }),
		container("c", "portainer", "portainer/portainer-ce", { IsPortainer: true }),
	];
	const running = new Map<string, boolean>(rows.map((row) => [row.Id, true]));
	const configs = new Map<string, DockerJson>(
		rows.map((row) => [
			row.Id,
			{
				Image: row.Image,
				Env: ["PATH=/bin", `TOKEN=${SECRET}`],
				Labels: row.Labels,
				Cmd: ["run"],
				Entrypoint: null,
			},
		]),
	);
	const fake = { crashing: false };

	const docker = (method: string, path: string, query: URLSearchParams, body: DockerJson): unknown => {
		const at = (pattern: RegExp) => pattern.exec(path)?.[1];
		if (path === "/_ping") return "OK";
		if (path === "/containers/json") return rows;
		if (path === "/containers/create") {
			const made_ = id(String(made.length + 1));
			made.push(body);
			rows.push(container(String(made.length), query.get("name")!, body.Image));
			configs.set(made_, body);
			running.set(made_, false);
			return { Id: made_ };
		}
		const one = at(/^\/containers\/([^/]+)/);
		if (one !== undefined) {
			const row = rows.find((candidate) => candidate.Id === one);
			if (row === undefined) return undefined;
			const act = at(/^\/containers\/[^/]+\/(\w+)/);
			if (method === "DELETE") {
				rows.splice(rows.indexOf(row), 1);
				return null;
			}
			if (act === "rename") row.Names = [`/${query.get("name")}`];
			if (act === "start" || act === "restart")
				running.set(one, !(fake.crashing && made.length > 0 && /^\d/.test(one)));
			if (act === "stop") running.set(one, false);
			if (act === "logs") {
				const lines = query.get("since") === null ? ["1 first", `2 key ${KEY}`] : [];
				return Buffer.concat(
					lines.map((line) => frame(1, `2026-12-23T10:00:0${line[0]}.500000000Z ${line.slice(2)}\n`)),
				);
			}
			if (act === "json") {
				return {
					Id: one,
					Name: row.Names[0],
					Image: "sha256:old",
					State: { Running: running.get(one), Status: running.get(one) ? "running" : "exited", ExitCode: 7 },
					RestartCount: 0,
					Config: configs.get(one),
					HostConfig: { NetworkMode: "bridge" },
					NetworkSettings: { Networks: { bridge: {} } },
					Mounts: [],
				};
			}
			return null;
		}
		if (path === "/images/create") return '{"status":"done"}\n';
		if (path.startsWith("/images/")) {
			return {
				Id: path.includes("sha256:old") ? "sha256:old" : "sha256:new",
				Config: { Env: ["PATH=/bin"], Cmd: ["run"] },
			};
		}
		return undefined;
	};

	const portainer = (method: string, path: string, query: URLSearchParams, body: DockerJson): unknown => {
		if (path === "/api/system/status") return { Version: "2.45.6" };
		if (path === "/api/endpoints") {
			return [
				{ Id: 1, Name: "local", Type: 1, Status: 1, Snapshots: [{ DockerVersion: "29.1.0" }] },
				{ Id: 2, Name: "cluster", Type: 5, Status: 1, Snapshots: [] },
			];
		}
		if (path === "/api/endpoints/1/registries") return [];
		if (path === "/api/stacks") return [...stacks.values()];
		const stack = stacks.get(Number(/^\/api\/stacks\/(\d+)/.exec(path)?.[1]));
		if (stack !== undefined) {
			if (path.endsWith("/file")) return { StackFileContent: "services: {}\n" };
			if (method === "PUT") stack.Env = body.Env;
			return stack;
		}
		if (path.startsWith("/api/endpoints/1/docker")) {
			return docker(method, path.slice("/api/endpoints/1/docker".length), query, body);
		}
		return undefined;
	};

	const server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "/", "http://fake");
		const method = request.method ?? "GET";
		const path = decodeURIComponent(url.pathname);
		const key = request.headers["x-api-key"] as string | undefined;
		const body = (await bodyOf(request)) ?? {};
		seen.push({ method, path, query: url.searchParams, key, body });
		const send = (status: number, value: unknown) => {
			response.statusCode = status;
			response.end(Buffer.isBuffer(value) || typeof value === "string" ? value : JSON.stringify(value));
		};
		if (key !== KEY) return send(401, { message: "Invalid JWT token" });
		const given = answers.get(`${method} ${path}`);
		if (given !== undefined) return send(given.status, given.body);
		const value = portainer(method, path, url.searchParams, body);
		if (value === undefined) return send(404, { message: "Unable to find it" });
		if (value === null) return send(204, "");
		return send(200, value);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return Object.assign(fake, {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		seen,
		answers,
		made,
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	});
}
