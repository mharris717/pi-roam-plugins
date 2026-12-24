// A cluster on a real server (`testServer`, with Pi's vault) against a stand-in Proxmox: who may do what, how it is
// connected, what it reads, and what a change comes to; and the agents' tools with a session worker and the test
// model: reads are free, a change waits for a person who may operate the cluster.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type JsonValue,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type Watchable,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type Change, type ChangeQuestion, type ClusterId, ClusterKind } from "../contract.ts";
import { details, headline, riskOf } from "../question.ts";
import { type FakePve, fakePve, SECRET, TOKEN_ID } from "./fake-pve.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let pve: FakePve;
let folder: string;
let owner: PagePerson;
let editor: PagePerson;
let viewer: PagePerson;
let home: WorkspaceId;
let cluster: ClusterId;

before(async () => {
	folder = await mkdtemp(join(tmpdir(), "proxmox-server-"));
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	home = await asServer(async (ctx) => {
		// Pi's file vault is made as its kind registers: a secret kept before is refused.
		const vault = (await ctx.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the vault", ctx));
		const things = await ctx.get(Things, {});
		const input = { folder: ids.folder(folder) };
		const pi = await things.pi({}, ctx);
		return (await makeWorkspace(things, Project, { workspace: pi, name: "Home", input, by: by(owner) }, ctx))
			.workspace;
	});
	editor = await person(t, { name: "Eda", in: [home], role: "editor" }, context);
	viewer = await person(t, { name: "Vic", in: [home], role: "viewer" }, context);
});
after(async () => {
	await t?.close(context);
	await pve?.close();
	await rm(folder, { recursive: true, force: true });
});

// Every case gets its own Proxmox and its own cluster, connected by the owner.
beforeEach(async () => {
	await pve?.close();
	pve = await fakePve();
	cluster = await newCluster("Lab");
	await connect();
});

describe("who may do what", () => {
	it("lets a viewer read, an editor change guests, and only an admin see and change the connection", async () => {
		const may = (who: PagePerson) =>
			hold(who, async (ref) =>
				[ref.overview, ref.change, ref.connection, ref.connect].map((it) => it !== undefined),
			);
		assert.deepEqual(await may(viewer), [true, false, false, false]);
		assert.deepEqual(await may(editor), [true, true, false, false]);
		assert.deepEqual(await may(owner), [true, true, true, true]);
	});
});

describe("the connection", () => {
	it("asks a person to check an unknown certificate before the token goes anywhere", async () => {
		cluster = await newCluster("Fresh");
		pve.requests.length = 0;
		const answer = await connect({ fingerprint: "" });
		assert.equal(answer.kind, "untrusted");
		assert.equal(answer.kind === "untrusted" && answer.certificate.fingerprint, pve.fingerprint);
		assert.deepEqual(pve.requests, []);
		await hold(owner, async (ref, ctx) => {
			await until(ref.status!, ({ kind }) => kind === "unconfigured", within("unconfigured", ctx));
		});
	});

	it("takes a new token for the certificate already trusted, and asks again about another", async () => {
		assert.equal((await connect({ fingerprint: "" })).kind, "connected");
		await hold(owner, async (ref) => assert.equal(ref.connection!.value.fingerprint, pve.fingerprint));
		await pve.close();
		pve = await fakePve();
		assert.equal((await connect({ fingerprint: "" })).kind, "untrusted");
	});

	it("keeps a working connection when a new token is refused", async () => {
		await assert.rejects(connect({ secret: "not-the-secret" }), /unauthorized/);
		await refreshed(async (ref) => assert.equal(ref.status!.value.kind, "online"));
	});

	it("shows the address and token ID to those who manage it, and the secret to nobody", async () => {
		await hold(owner, async (ref) => {
			assert.deepEqual(ref.connection!.value, { url: pve.url, tokenId: TOKEN_ID, fingerprint: pve.fingerprint });
			assert.ok(!JSON.stringify([ref.status!.value, ref.overview!.value]).includes(SECRET));
		});
	});

	it("keeps the last reading while Proxmox is away, and forgets it with the connection", async () => {
		await refreshed(async (ref, ctx) => {
			await pve.close();
			await ref.refresh!(ctx);
			const status = ref.status!.value;
			assert.equal(status.kind === "failed" && status.problem, "unreachable");
			assert.equal(ref.overview!.value?.guests.length, 4);
			await ref.disconnect!(ctx);
			await until(ref.status!, ({ kind }) => kind === "unconfigured", within("disconnected", ctx));
			assert.equal(ref.overview!.value, null);
			assert.equal(ref.connection!.value.url, "");
		});
	});
});

describe("the overview", () => {
	it("reads nodes, guests, storage and tasks", async () => {
		await refreshed(async (ref) => {
			const { cluster: name, quorate, version, nodes, guests, storages } = ref.overview!.value!;
			assert.deepEqual([name, quorate, version], ["lab", true, "9.3.1"]);
			assert.deepEqual(
				nodes.map(({ name, online, cpu }) => [name, online, cpu]),
				[
					["pve", true, 0.25],
					["spare", false, null],
				],
			);
			assert.deepEqual(
				guests.map(({ vmid, type, status, template, memory }) => [vmid, type, status, template, memory]),
				[
					[101, "qemu", "running", false, 1e9],
					[102, "qemu", "stopped", false, null],
					[201, "lxc", "running", false, 1e9],
					[900, "qemu", "stopped", true, null],
				],
			);
			assert.deepEqual(guests[0]?.tags, ["prod", "web"]);
			// A shared storage once, available where one node reaches it.
			assert.deepEqual(
				storages.map(({ name, shared, available }) => [name, shared, available]),
				[["nas", true, true]],
			);
		});
	});

	it("still reads with a token that may not see the cluster itself", async () => {
		pve.forbid.add("/cluster/status").add("/cluster/tasks");
		await refreshed(async (ref) => {
			assert.equal(ref.status!.value.kind, "online");
			assert.deepEqual([ref.overview!.value?.cluster, ref.overview!.value?.guests.length], ["", 4]);
		});
	});
});

describe("a change", () => {
	it("to a guest that hangs is still running, and leaves the others as they were", async () => {
		await hold(editor, async (ref, ctx) => {
			pve.hang.add("/nodes/pve/tasks/").add("/nodes/pve/qemu/102/status/current");
			const stuck = await ref.change!({ vmid: 102, guest: "db", change: power("start") }, ctx);
			assert.equal(stuck.state, "running");
			assert.equal(statusOf(ref, 102), "stopped");
			pve.hang.delete("/nodes/pve/tasks/");
			// A second question would keep another of Proxmox's few workers busy.
			await ref.refresh!(ctx);
			assert.equal(pve.requests.filter((each) => each === "GET /nodes/pve/qemu/102/status/current").length, 1);
			const other = await ref.change!({ vmid: 101, guest: "web", change: power("stop") }, ctx);
			assert.equal(other.state, "done");
			assert.equal(statusOf(ref, 101), "stopped");
		});
	});

	it("shows a guest's new state at once, though Proxmox's list lags behind", async () => {
		await hold(editor, async (ref, ctx) => {
			const result = await ref.change!({ vmid: 102, guest: "db", change: power("start") }, ctx);
			assert.equal(result.state, "done");
			assert.equal(statusOf(ref, 102), "running");
			await ref.change!({ vmid: 102, guest: "db", change: power("pause") }, ctx);
			assert.equal(statusOf(ref, 102), "paused");
		});
	});

	it("says why a task failed that Proxmox had taken", async () => {
		await hold(editor, async (ref, ctx) => {
			const result = await ref.change!({ vmid: 101, guest: "web", change: power("start") }, ctx);
			assert.deepEqual([result.state, result.detail], ["failed", "VM 101 is in the wrong state"]);
			const report = await ref.task!({ upid: result.upid }, ctx);
			assert.deepEqual([report.state, report.detail, report.log.length], ["failed", result.detail, 200]);
			// The end of a long log, not where the first page of it stops.
			assert.equal(report.log.at(-1), `TASK ${result.detail}`);
		});
	});

	it("refuses a renamed or missing guest, a template, and what a container can't do, before Proxmox", async () => {
		await hold(editor, async (ref, ctx) => {
			const refused = (vmid: number, guest: string, change: Change, words: RegExp) =>
				assert.rejects(ref.change!({ vmid, guest, change }, ctx), words);
			await refused(101, "old-name", power("stop"), /now called web/);
			await refused(555, "none", power("stop"), /no guest 555/);
			await refused(900, "base", power("start"), /template/);
			await refused(201, "dns", power("reset"), /Containers can't/);
			await refused(101, "web", { kind: "snapshot-delete", snapshot: "../../900" }, /snapshot/);
		});
		assert.deepEqual(pve.changes(), []);
	});

	it("takes, lists, rolls back and deletes a snapshot; memory only of a running machine", async () => {
		await hold(editor, async (ref, ctx) => {
			const take = (vmid: number, guest: string) =>
				ref.change!(
					{
						vmid,
						guest,
						change: { kind: "snapshot-create", snapshot: "clean", description: "Before", memory: true },
					},
					ctx,
				);
			await take(101, "web");
			await take(102, "db");
			const [web] = await ref.snapshots!({ vmid: 101 }, ctx);
			const [db] = await ref.snapshots!({ vmid: 102 }, ctx);
			assert.deepEqual([web?.name, web?.description, web?.memory, web?.current], ["clean", "Before", true, true]);
			assert.equal(db?.memory, false);
			for (const kind of ["snapshot-rollback", "snapshot-delete"] as const) {
				const result = await ref.change!({ vmid: 101, guest: "web", change: { kind, snapshot: "clean" } }, ctx);
				assert.equal(result.state, "done");
			}
			assert.deepEqual(await ref.snapshots!({ vmid: 101 }, ctx), []);
		});
	});
});

describe("backups, metrics and the connection test", () => {
	it("lists a guest's backups newest first, and makes one", async () => {
		await hold(editor, async (ref, ctx) => {
			const { backups, storages } = await ref.backups!({ vmid: 101 }, ctx);
			assert.deepEqual(storages, ["nas"]);
			assert.deepEqual(
				backups.map(({ volid, notes, protected: kept }) => [volid, notes, kept]),
				[
					["nas:backup/new", "", true],
					["nas:backup/old", "before", false],
				],
			);
			const change = { kind: "backup", storage: "nas", mode: "snapshot", compress: "zstd", notes: "a\nb" } as const;
			assert.equal((await ref.change!({ vmid: 101, guest: "web", change }, ctx)).state, "done");
			assert.deepEqual(pve.lastForm(), {
				...{ vmid: "101", storage: "nas", mode: "snapshot", compress: "zstd", "notes-template": "a\\nb" },
			});
		});
	});

	it("reads recorded figures, with gaps where there are none", async () => {
		await hold(viewer, async (ref, ctx) => {
			const points = await ref.metrics!({ node: "pve", vmid: 101, timeframe: "day" }, ctx);
			assert.deepEqual(
				points.map(({ cpu, memory, netIn, diskRead }) => [cpu, memory, netIn, diskRead]),
				[
					[null, null, null, null],
					[0.5, 1e9, 10, null],
				],
			);
		});
	});

	it("says what the token may do", async () => {
		await hold(owner, async (ref, ctx) => {
			const { version, may } = await ref.test!({}, ctx);
			assert.equal(version, "9.3.1");
			assert.deepEqual(may, { read: true, power: true, snapshot: false, backup: false, commands: false });
			pve.forbid.add("/version");
			await assert.rejects(ref.test!({}, ctx), /forbidden/);
		});
	});
});

describe("workflows", () => {
	const run = (workflow: string, fields: Record<string, JsonValue> = {}, guest?: string) =>
		hold(editor, (ref, ctx) =>
			ref.run!({ act: { kind: "workflow", workflow, fields }, ...(guest === undefined ? {} : { guest }) }, ctx),
		);

	it("let a viewer look, and only look", async () => {
		await hold(viewer, async (ref, ctx) => {
			assert.equal(ref.run, undefined);
			const found = await ref.look!({ workflow: "guest.list", fields: { search: "db" } }, ctx);
			assert.deepEqual(found, [
				{ vmid: 102, type: "qemu", name: "db", node: "pve", status: "stopped", tags: ["prod", "web"] },
			]);
			const start = ref.look!({ workflow: "vm.start", fields: { vmid: 102 } }, ctx);
			await assert.rejects(start, /changes things/);
		});
		assert.deepEqual(pve.changes(), []);
	});

	it("stop cleanly, and pull the plug only with force", async () => {
		await run("vm.stop", { vmid: 101 });
		await run("vm.start", { vmid: 101 });
		await run("vm.stop", { vmid: 101, force: true });
		const said = pve.changes().map((change) => change.split("/").at(-1));
		assert.deepEqual(said, ["shutdown", "start", "stop"]);
	});

	it("say that a guest is missing without speaking of a change", async () => {
		await assert.rejects(run("vm.status", { vmid: 555 }), (error: Error) => {
			assert.match(error.message, /no guest 555/);
			assert.doesNotMatch(error.message, /changed/);
			return true;
		});
	});

	it("run a command in a guest and answer its output", async () => {
		const fields = { vmid: 101, command: "echo hello | cat", shell: "posix" };
		assert.deepEqual(await run("vm.agent.exec", fields), {
			...{ pid: 7, exited: true, exitcode: 0, stdout: "hello\n", stderr: "" },
		});
		assert.deepEqual(pve.lastForm(), { command: "/bin/sh|-c|echo hello | cat" });
	});

	it("read a node's journal without its bookmarks", async () => {
		assert.deepEqual(await run("node.log", { node: "pve" }), ["a line"]);
	});

	it("put an ISO in a CD drive, never over a disk", async () => {
		await run("vm.iso.attach", { vmid: 101, iso_volume: "nas:iso/debian.iso" });
		assert.deepEqual(pve.lastForm(), { ide2: "nas:iso/debian.iso,media=cdrom" });
		await assert.rejects(run("vm.iso.detach", { vmid: 101, slot: "scsi0" }), /holds a disk/);
	});

	it("keep only the metrics asked for, and name them when one is unknown", async () => {
		assert.deepEqual(await run("metrics.vm", { vmid: 101, metrics: ["cpu"] }), [{ at: 1_798_000_060_000, cpu: 0.5 }]);
		await assert.rejects(run("metrics.vm", { vmid: 101, metrics: ["heat"] }), /no metric heat.*cpu, maxmem/);
	});

	it("refuse the other type of guest, and one renamed since a person read its name", async () => {
		await assert.rejects(run("vm.stop", { vmid: 201 }), /dns.*container/);
		await assert.rejects(run("vm.stop", { vmid: 101 }, "old-name"), /now called web/);
		assert.deepEqual(pve.changes(), []);
	});
});

describe("agents", () => {
	it("find a workflow step by step without asking anyone", async () => {
		const session = await sessionRunning(`
			const cluster = ${JSON.stringify(cluster)};
			const at = await tools.${TOOL}discover({ cluster });
			const found = await tools.${TOOL}capabilities({ search: "snapshot create" });
			const help = await tools.${TOOL}workflow_help({ workflow: "vm.snapshot.create" });
			const guests = await tools.${TOOL}workflow({ cluster, workflow: "guest.list" });
			const raw = await tools.${TOOL}request({ cluster, path: "/version" });
			return JSON.stringify([at.guests, found.length, help.required.map((it) => it.name), guests.length, raw]);`);
		const said = lastToolResult(await send(session));
		assert.ok(
			said.includes('[{"all":4,"running":2,"stopped":2},2,["vmid","snapshot_name"],4,{"version":"9.3.1"}]'),
			said,
		);
		assert.equal(await inboxCount(owner), 0);
	});

	it("change a guest once an editor of the cluster says yes, and not before", async () => {
		const session = await sessionCalling("vm.shutdown", { vmid: 101 });
		const answering = send(session);
		const request = await asked(editor);
		assert.deepEqual(pve.changes(), [], "nothing happens while it waits");
		await answer(editor, request, true);
		assert.match(lastToolResult(await answering), /"state":"done"/);
		assert.deepEqual(pve.changes(), ["POST /nodes/pve/qemu/101/status/shutdown"]);
	});

	it("name a guest made a moment ago, which Proxmox lists without its name", async () => {
		pve.guests.get(102)!.unnamed = true;
		const session = await sessionCalling("vm.start", { vmid: 102 });
		const answering = send(session);
		const request = await asked(owner);
		const { description } = await as(owner, async (ctx) => (await ctx.get(Request, { request })).read!({}, ctx));
		assert.match(description, /virtual machine 102 \(db\)/);
		pve.guests.get(102)!.unnamed = false;
		await answer(owner, request, true);
		assert.match(lastToolResult(await answering), /"state":"done"/);
	});

	it("name the guest a restore would replace, and don't replace another", async () => {
		const fields = { node: "pve", backup_volid: "nas:backup/new", vmid: 102, overwrite: true };
		const session = await sessionCalling("backup.restore", fields);
		const answering = send(session);
		const request = await asked(owner);
		const { description } = await as(owner, async (ctx) => (await ctx.get(Request, { request })).read!({}, ctx));
		assert.match(description, /Restore a backup over virtual machine 102 \(db\).*replaced, disks and all/);
		pve.guests.get(102)!.name = "other";
		await answer(owner, request, true);
		assert.match(lastToolResult(await answering), /now called other, not db/);
		assert.deepEqual(pve.changes(), []);
	});

	it("make a raw change only with a yes", async () => {
		const session = await sessionRunning(
			`return await tools.${TOOL}request({ cluster: "${cluster}", method: "POST", path: "/pools", params: { poolid: "a" } });`,
		);
		const answering = send(session);
		const request = await asked(owner);
		assert.deepEqual(pve.changes(), []);
		await answer(owner, request, true);
		await answering;
		assert.deepEqual([pve.changes(), pve.lastForm()], [["POST /pools"], { poolid: "a" }]);
	});

	it("don't change it when a person says no", async () => {
		const session = await sessionCalling("vm.snapshot.rollback", { vmid: 101, snapshot_name: "clean" });
		const answering = send(session);
		await answer(owner, await asked(owner), false);
		assert.match(lastToolResult(await answering), /declined this change/);
		assert.deepEqual(pve.changes(), []);
	});

	it("ask only people who may operate the cluster themselves", async () => {
		const session = await sessionCalling("vm.stop", { vmid: 101 });
		// A Participant of the session: enough to answer its requests, not to operate the cluster above it.
		const guest = await person(t, { name: "Gus", in: [session], role: "participant" }, context);
		const answering = send(session);
		const request = await asked(editor);
		assert.equal(await inboxCount(guest), 0);
		await assert.rejects(answer(guest, request, true));
		assert.deepEqual(pve.changes(), []);
		await answer(editor, request, true);
		assert.match(lastToolResult(await answering), /"state":"done"/);
	});

	it("only read a cluster set to read only, and ask nobody", async () => {
		await hold(owner, (ref, ctx) => ref.setAgentAccess!({ access: "readonly" }, ctx));
		const session = await sessionCalling("vm.stop", { vmid: 101 });
		assert.match(lastToolResult(await send(session)), /Agents may only read/);
		assert.equal(await inboxCount(owner), 0);
		assert.deepEqual(pve.changes(), []);
	});

	it("never get a console or Proxmox's access control, and nobody is asked", async () => {
		for (const path of ["/nodes/pve/qemu/101/termproxy", "/access/users/pi@pve/token/more"]) {
			const session = await sessionRunning(
				`return await tools.${TOOL}request({ cluster: "${cluster}", method: "POST", path: "${path}" });`,
			);
			assert.match(lastToolResult(await send(session)), /aren't open to agents|don't change who may do what/);
		}
		assert.equal(await inboxCount(owner), 0);
		assert.deepEqual(pve.changes(), []);
	});

	it("ask in words that name the guest, the cluster, what is lost and every argument", () => {
		const question = (act: ChangeQuestion["act"], about = true): ChangeQuestion => ({
			...{ cluster, clusterName: "Lab", act },
			guest: about ? { vmid: 101, name: "web", type: "qemu", node: "pve" } : null,
		});
		const exec = question({
			kind: "workflow",
			workflow: "vm.agent.exec",
			fields: { vmid: 101, command: "rm -r /x" },
		});
		assert.equal(headline(exec), "Run a command in virtual machine 101 (web) on pve, Lab");
		assert.deepEqual(details(exec), ["command: rm -r /x"]);
		assert.match(riskOf(exec), /usually root/);
		const raw = question({ kind: "request", method: "DELETE", path: "/pools/a", params: { force: true } }, false);
		assert.deepEqual([headline(raw), details(raw)], ["Send DELETE /pools/a to Lab", ["force: true"]]);
	});
});

type Ref = Awaited<ReturnType<typeof clusterOf>>;

function clusterOf(ctx: Ctx<PiRoamPrincipal>) {
	return ctx.get(ClusterKind.contract, { workspace: home, thing: cluster });
}

/** Runs `fn` with the cluster as `who` holds it in Home. */
function hold<T>(who: PagePerson, fn: (ref: Ref, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return as(who, async (ctx) => fn(await clusterOf(ctx), ctx));
}

/** Runs `fn` as the owner, once the cluster was read again. */
function refreshed(fn: (ref: Ref, ctx: Ctx<PiRoamPrincipal>) => Promise<void>): Promise<void> {
	return hold(owner, async (ref, ctx) => {
		await ref.refresh!(ctx);
		await until(ref.overview!, (overview) => overview !== null, within("the overview", ctx));
		await fn(ref, ctx);
	});
}

function statusOf(ref: Ref, vmid: number) {
	return ref.overview!.value?.guests.find((guest) => guest.vmid === vmid)?.status;
}

function power(action: Extract<Change, { kind: "power" }>["action"]): Change {
	return { kind: "power", action };
}

function connect(changed: { readonly secret?: string; readonly fingerprint?: string } = {}) {
	const target = { url: pve.url, tokenId: TOKEN_ID, secret: SECRET, fingerprint: pve.fingerprint, ...changed };
	return hold(owner, (ref, ctx) => ref.connect!(target, ctx));
}

function newCluster(name: string): Promise<ClusterId> {
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		return (await makeThing(things, ClusterKind, { workspace: home, name, input: {}, by: by(owner) }, ctx)).thing;
	});
}

/** The agents' tools of a cluster, but for their verb. */
const TOOL = "rcarmo__proxmox__cluster__";

/** A session in Home whose model runs workflow `workflow`, then answers "Done.". */
function sessionCalling(workflow: string, fields: Readonly<Record<string, JsonValue>>): Promise<SessionId> {
	return sessionRunning(`return await tools.${TOOL}workflow(${JSON.stringify({ cluster, workflow, fields })});`);
}

/** A session in Home whose model runs `code`, then answers "Done.". */
async function sessionRunning(code: string): Promise<SessionId> {
	const provider = await testModelProvider(
		t,
		{ workspace: home, by: owner, script: [callAnswer("codemode", { code }), "Done."] },
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const args = { workspace: home, name: "Errands", input: { model }, by: by(owner) };
		return sessionOf((await makeWorkspace(things, SessionWorkspace, args, ctx)).workspace);
	});
}

/** Sends the owner's input to `session` and waits for the agent's answer; the conversation's window then. */
async function send(session: SessionId): Promise<ConversationView> {
	await as(owner, async (ctx) => {
		const feed = await mainOf(session, ctx);
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	return as(owner, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		// The contract carries the view as plain JSON.
		const view = read.view as Watchable<ConversationView | null>;
		return (await until(view, finished, within("the answer", ctx)))!;
	});
}

/** `session`'s main conversation, as the caller of `ctx` holds it. */
async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** The request `who` is asked to answer: waits for it in their Inbox. */
function asked(who: PagePerson) {
	return as(who, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) return row.request;
				await until(inbox.revision, (now) => now !== revision, within("the approval request", ctx));
			}
		} finally {
			await watching.stop();
		}
	});
}

function answer(who: PagePerson, request: Awaited<ReturnType<typeof asked>>, allow: boolean) {
	return as(who, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow } }, ctx));
}

/** How many requests `who` may answer now. */
function inboxCount(who: PagePerson) {
	return as(who, async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx));
}

function finished(view: ConversationView | null): boolean {
	return view?.entries.some((entry) => entry.kind === "pi.assistant" && textOf(entry) === "Done.") ?? false;
}

/** The text of the window's last tool result. */
function lastToolResult(view: ConversationView): string {
	const message = view.entries.filter((entry) => entry.kind === "pi.tool-result").at(-1)?.model?.[0];
	if (message?.role !== "toolResult") return "";
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function textOf(entry: EntryRecord): string | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return undefined;
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function by(who: PagePerson) {
	return { kind: "person", person: who.person } as const;
}

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
