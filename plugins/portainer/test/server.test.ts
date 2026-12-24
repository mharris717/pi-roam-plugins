import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type JsonValue,
	type PiRoamPrincipal,
	type Reference,
	type Role,
	until,
} from "@earendil-works/pi-roam/v1";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { EndpointKind } from "../contract.ts";
import type { DockerJson } from "../docker.ts";
import { portainerPlugin } from "../plugin.ts";
import portainerServer from "../server.ts";
import { type FakePortainer, fakePortainer, KEY, SECRET } from "./fake-portainer.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

type Endpoint = Reference<(typeof EndpointKind)["contract"]>;
type Call = Ctx<PiRoamPrincipal>;

let k: KindServer<typeof EndpointKind>;
let portainer: FakePortainer;
/** What the stand-in of `pi.secrets` keeps, by token. */
let vault: Map<string, Uint8Array>;

/** `pi.secrets` in memory: only the members the endpoint uses answer. */
const secrets = defineFacet((host) => {
	let last = 0;
	const missing = async (): Promise<never> => {
		throw new Error("not in this stand-in");
	};
	host.serve(Secrets, () => ({
		put: async ({ value }) => {
			const token = `t${++last}`;
			vault.set(token, value.slice());
			return token;
		},
		get: async ({ token }) => vault.get(token)!.slice(),
		remove: async ({ token }) => {
			vault.delete(token);
			return null;
		},
		replace: missing,
		keepOnly: missing,
		seal: missing,
		unseal: missing,
		stageRecoveryKey: missing,
		unstageRecoveryKey: missing,
	}));
});

beforeEach(async () => {
	vault = new Map();
	portainer = await fakePortainer();
	k = await kindServer({ name: portainerPlugin.name, root: ROOT, server: portainerServer }, EndpointKind, context, [
		{ name: "pi.secrets", facet: secrets },
	]);
});
afterEach(async () => {
	await k.close();
	await portainer.close();
});

/** Runs `fn` as a person with `role` on a new endpoint, its key saved unless `key` is false. */
async function as<T>(role: Role, fn: (ref: Endpoint, ctx: Call) => Promise<T>, key = true): Promise<T> {
	const thing = await k.thingIn(k.pi, "Fleet", { url: portainer.url });
	const admin = await k.person("Ada");
	await k.role(k.pi, thing, { kind: "person", person: admin.person }, "admin");
	if (key) {
		await k.holding(admin, k.pi, thing, (ref, ctx) =>
			ref.configure!({ url: portainer.url, allowInsecureTls: false, key: KEY }, ctx),
		);
	}
	const person = await k.person("Ann");
	await k.role(k.pi, thing, { kind: "person", person: person.person }, role);
	return k.holding(person, k.pi, thing, fn);
}

const result = async (answer: Promise<{ result: unknown }>) => (await answer).result as DockerJson;
const requests = (method: string) => portainer.seen.filter((one) => one.method === method).map((one) => one.path);

it("gives each role its ticks, and no more", async () => {
	const methods = { look: 0, examine: 1, run: 2, configure: 2, clearKey: 2, send: 3 } as const;
	for (const [level, role] of (["viewer", "participant", "editor", "admin"] as const).entries()) {
		await as(role, async (ref) => {
			for (const [method, needed] of Object.entries(methods)) {
				assert.equal(ref[method as keyof typeof methods] !== undefined, level >= needed, `${role}: ${method}`);
			}
		});
	}
});

it("never takes a workflow through a lesser tick", async () => {
	await as("viewer", async (ref, ctx) => {
		for (const workflow of ["container.stop", "container.logs"] as const) {
			await assert.rejects(ref.look!({ workflow, params: { container: "proxy" } }, ctx), /permission/);
		}
	});
	await as("participant", async (ref, ctx) => {
		await assert.rejects(
			ref.examine!({ workflow: "container.stop", params: { container: "proxy" } }, ctx),
			/"operate" permission/,
		);
	});
	assert.deepEqual(requests("POST"), []);
});

it("tests the connection and keeps its health", async () => {
	await as("editor", async (ref, ctx) => {
		const health = await ref.check!({}, ctx);
		assert.deepEqual([health.status, health.version, health.environments], ["ok", "2.45.6", 2]);
		await until(ref.health!, ({ status }) => status === "ok", within("the health", ctx));

		const refused = await ref.configure!({ url: portainer.url, allowInsecureTls: false, key: "ptr_wrong" }, ctx);
		assert.equal(refused.status, "error");
		assert.match(refused.message ?? "", /refused the API key/);
		assert.equal(vault.size, 1, "the replaced key is gone from the vault");
	});
});

it("asks for a key before it calls Portainer", async () => {
	await as(
		"editor",
		async (ref, ctx) => {
			await assert.rejects(ref.look!({ workflow: "endpoint.list", params: {} }, ctx), /no API key yet/);
			await assert.rejects(
				ref.configure!({ url: portainer.url, allowInsecureTls: false, key: "a b" }, ctx),
				/isn't a/,
			);
		},
		false,
	);
	assert.equal(portainer.seen.length, 0);
});

it("never sends a saved key to another address, or past weaker certificate checks", async () => {
	const other = await fakePortainer();
	try {
		for (const change of [
			{ url: other.url, allowInsecureTls: false },
			{ url: portainer.url, allowInsecureTls: true },
		]) {
			await as("editor", async (ref, ctx) => {
				const before = portainer.seen.length;
				await ref.configure!(change, ctx);
				await until(ref.hasKey!, (has) => !has, within("the key gone", ctx));
				await assert.rejects(ref.look!({ workflow: "endpoint.list", params: {} }, ctx), /no API key yet/);
				assert.equal(portainer.seen.length, before);
			});
			assert.equal(vault.size, 0);
		}
		assert.equal(other.seen.length, 0);
	} finally {
		await other.close();
	}
});

it("forgets the key on request", async () => {
	await as("editor", async (ref, ctx) => {
		await ref.clearKey!(ctx);
		await until(ref.hasKey!, (has) => !has, within("the key gone", ctx));
		assert.equal(vault.size, 0);
	});
});

it("answers without secret values, the endpoint's own key included", async () => {
	await as("participant", async (ref, ctx) => {
		const look = (workflow: "stack.list" | "container.list") => ref.look!({ workflow, params: {} }, ctx);
		const examine = (
			workflow: "stack.file" | "container.inspect" | "container.compose" | "container.logs",
			params: DockerJson,
		) => ref.examine!({ workflow, params }, ctx);
		const answers = [
			await look("stack.list"),
			await look("container.list"),
			await examine("stack.file", { stack: "blog" }),
			await examine("container.inspect", { container: "proxy" }),
			await examine("container.compose", { container: "proxy" }),
			await examine("container.logs", { container: "proxy" }),
		];
		const text = JSON.stringify(answers);
		assert.ok(!text.includes(SECRET), "no variable's value");
		assert.ok(!text.includes(KEY), "not the key a log line held");
		assert.match(text, /DB_PASSWORD/);
		assert.match(text, /TOKEN/);
	});
});

it("reads logs on from where the last answer ended", async () => {
	await as("participant", async (ref, ctx) => {
		const logs = (params: Record<string, JsonValue>) =>
			result(ref.examine!({ workflow: "container.logs", params: { container: "proxy", ...params } }, ctx));
		const first = await logs({ tail: 5 });
		assert.equal(first.lines.length, 2);
		const next = await logs({ since: first.next });
		assert.deepEqual([next.lines, next.next], [[], first.next]);
		const asked = portainer.seen.filter(({ path }) => path.endsWith("/logs")).map(({ query }) => query);
		assert.deepEqual([asked[0]!.get("tail"), asked[1]!.get("since")], ["5", first.next]);
	});
});

it("redeploys a stack with the variables Portainer has, from its file or from Git", async () => {
	await as("editor", async (ref, ctx) => {
		await result(ref.run!({ workflow: "stack.pull-and-update", params: { stack: "blog" } }, ctx));
		await result(ref.run!({ workflow: "stack.pull-and-update", params: { stack: 2 } }, ctx));
		const [file, git] = portainer.seen.filter(({ method }) => method === "PUT");
		assert.equal(file!.path, "/api/stacks/1");
		assert.deepEqual(file!.body.Env, [{ name: "DB_PASSWORD", value: SECRET }]);
		assert.deepEqual([file!.body.StackFileContent, file!.body.RepullImageAndRedeploy], ["services: {}\n", true]);
		assert.equal(git!.path, "/api/stacks/2/git/redeploy");
		assert.equal(git!.body.RepositoryReferenceName, "refs/heads/main");
		await assert.rejects(
			ref.run!({ workflow: "stack.update", params: { stack: "infra", content: "x" } }, ctx),
			/deployed from Git/,
		);
	});
});

it("says why a deployment failed", async () => {
	portainer.answers.set("GET /api/stacks/1", {
		status: 200,
		body: { Id: 1, Name: "blog", Status: 4, DeploymentStatus: [{ Message: "manifest unknown" }] },
	});
	await as("editor", async (ref, ctx) => {
		await assert.rejects(
			ref.run!({ workflow: "stack.pull-and-update", params: { stack: "blog" } }, ctx),
			/couldn't deploy blog: manifest unknown/,
		);
	});
});

it("upgrades a container, and puts the old one back when the new one stops", async () => {
	await as("editor", async (ref, ctx) => {
		const upgrade = () =>
			result(ref.run!({ workflow: "container.upgrade", params: { container: "proxy", wait: 3, force: true } }, ctx));
		portainer.crashing = true;
		const back = await upgrade();
		assert.deepEqual([back.status, back.id], ["rolled-back", "a".repeat(64)]);
		assert.match(back.reason, /exit code 7/);
		portainer.crashing = false;
		assert.equal((await upgrade()).status, "upgraded");
		assert.deepEqual(portainer.made[0].Env, [`TOKEN=${SECRET}`], "its own variable goes along, on the server");
	});
});

it("lets nothing else change a container while its upgrade waits", async () => {
	await as("editor", async (ref, ctx) => {
		type Change = "container.upgrade" | "container.stop" | "container.restart" | "container.delete" | "stack.stop";
		const run = (workflow: Change, params: DockerJson) => ref.run!({ workflow, params }, ctx);
		const started = async (count: number) => {
			const enough = () => requests("POST").filter((path) => /\/\d{64}\/start$/.test(path)).length >= count;
			for (let tries = 0; !enough(); tries++) {
				assert.ok(tries < 100, `upgrade ${count} never started its new container`);
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
		};
		const first = result(run("container.upgrade", { container: "proxy", wait: 3 }));
		await started(1);
		const parked = (await result(ref.look!({ workflow: "container.list", params: {} }, ctx))).find(
			(row: DockerJson) => row.name.startsWith("proxy-before-upgrade-"),
		).name;
		for (const container of ["proxy", parked]) {
			await assert.rejects(run("container.upgrade", { container, force: true }), /still under way/);
			await assert.rejects(run("container.stop", { container }), /still under way/);
			await assert.rejects(run("container.restart", { container }), /still under way/);
			await assert.rejects(run("container.delete", { container, confirm: true, force: true }), /still under way/);
		}
		const upgraded = await first;
		assert.equal(upgraded.status, "upgraded");
		assert.deepEqual(requests("DELETE"), [`/api/endpoints/1/docker/containers/${"a".repeat(64)}`]);
		await run("container.stop", { container: "proxy" });

		const inStack = result(run("container.upgrade", { container: "blog-web-1", allowStack: true, wait: 3 }));
		await started(2);
		await assert.rejects(run("stack.stop", { stack: "blog" }), /still under way/);
		assert.equal((await inStack).status, "upgraded");
	});
});

it("refuses what would break the fleet, before anything changes", async () => {
	await as("editor", async (ref, ctx) => {
		const run = (workflow: "container.stop" | "container.delete" | "container.upgrade", params: DockerJson) =>
			ref.run!({ workflow, params }, ctx);
		await assert.rejects(run("container.stop", { container: "portainer" }), /Portainer itself/);
		await assert.rejects(run("container.upgrade", { container: "blog-web-1" }), /stack_pull_and_update/);
		await assert.rejects(run("container.upgrade", { container: "svc.1.abc" }), /task of the Swarm service svc/);
		await assert.rejects(run("container.delete", { container: "proxy" }), /confirm/);
		await assert.rejects(run("container.stop", { container: "nope" }), /No container "nope" in local/);
		await assert.rejects(
			run("container.stop", { container: "proxy", environment: "cluster" }),
			/kubernetes environment/,
		);
	});
	assert.deepEqual([requests("POST"), requests("DELETE")], [[], []]);
});

it("sends raw requests to the endpoint's own API only", async () => {
	await as("admin", async (ref, ctx) => {
		const answer = await ref.send!({ method: "GET", path: "/api/system/status" }, ctx);
		assert.deepEqual(answer, { status: 200, body: { Version: "2.45.6" } });
		assert.equal((await ref.send!({ method: "GET", path: "/api/nope" }, ctx)).status, 404);
		for (const path of ["https://evil.example/api/x", "//evil.example/api", "/api/../secret", "/other"]) {
			await assert.rejects(ref.send!({ method: "GET", path }, ctx), path);
		}
	});
});
