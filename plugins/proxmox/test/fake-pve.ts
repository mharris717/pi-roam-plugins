// A stand-in Proxmox VE API for the tests: HTTPS with a certificate of its own, one node, a few guests whose power
// state and snapshots change as Proxmox's do. As the real one, it answers a change with a task before the change is
// known to work, and its list of guests (`/cluster/resources`) lags behind what a node says of one guest.
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

export const TOKEN_ID = "pi@pve!roam";
export const SECRET = "11111111-2222-3333-4444-555555555555";

type Guest = {
	type: "qemu" | "lxc";
	name: string;
	/** Made a moment ago: the cluster's list has no name of it yet. */
	unnamed?: boolean;
	/** What the node says now. */
	status: string;
	/** What the cluster's list still says. */
	listed: string;
	template?: number;
	snapshots: { name: string; description: string; vmstate: number }[];
};

export type FakePve = {
	readonly url: string;
	readonly fingerprint: string;
	readonly guests: Map<number, Guest>;
	/** Every request that got as far as HTTP: `METHOD path`. */
	readonly requests: string[];
	/** The form of the last changing one. */
	readonly lastForm: () => Readonly<Record<string, string>>;
	/** The changing ones among them. */
	readonly changes: () => string[];
	/** Refuses every path starting with one of these, as a token without the permission. */
	readonly forbid: Set<string>;
	/** Never answers a path starting with one of these, as for a guest that hangs. */
	readonly hang: Set<string>;
	close(): Promise<void>;
};

/** Starts a fake Proxmox with a certificate made for it. */
export async function fakePve(): Promise<FakePve> {
	const { key, cert } = selfSigned();
	const guests = new Map<number, Guest>([
		[101, { type: "qemu", name: "web", status: "running", listed: "running", snapshots: [] }],
		[102, { type: "qemu", name: "db", status: "stopped", listed: "stopped", snapshots: [] }],
		[201, { type: "lxc", name: "dns", status: "running", listed: "running", snapshots: [] }],
		[900, { type: "qemu", name: "base", status: "stopped", listed: "stopped", template: 1, snapshots: [] }],
	]);
	const requests: string[] = [];
	const forbid = new Set<string>();
	const hang = new Set<string>();
	const tasks = new Map<string, string>();

	let form: Record<string, string> = {};

	const task = (type: string, vmid: number, exit = "OK") => {
		const upid = `UPID:pve:0000${tasks.size}:0001:6B2C5700:${type}:${vmid}:${TOKEN_ID}:`;
		tasks.set(upid, exit);
		return upid;
	};

	const change = (method: string, guest: Guest, vmid: number, rest: string, body: URLSearchParams): string => {
		const power = /^\/status\/(\w+)$/.exec(rest)?.[1];
		if (power !== undefined) {
			const running = guest.status !== "stopped";
			if (power === "start" ? running : !running)
				return task(`qm${power}`, vmid, `VM ${vmid} is in the wrong state`);
			guest.status = { stop: "stopped", shutdown: "stopped", suspend: "paused" }[power] ?? "running";
			return task(`qm${power}`, vmid);
		}
		if (guest.type === "lxc") return task("vzsnapshot", vmid, "snapshot feature is not available");
		if (method === "POST" && rest === "/snapshot") {
			const name = body.get("snapname") ?? "";
			const vmstate = Number(body.get("vmstate") ?? 0);
			guest.snapshots.push({ name, description: body.get("description") ?? "", vmstate });
			return task("qmsnapshot", vmid);
		}
		const name = decodeURIComponent(rest.split("/")[2] ?? "");
		const at = guest.snapshots.findIndex((each) => each.name === name);
		if (at < 0) return task("qmrollback", vmid, `snapshot '${name}' does not exist`);
		if (method === "DELETE") guest.snapshots.splice(at, 1);
		return task(method === "DELETE" ? "qmdelsnapshot" : "qmrollback", vmid);
	};

	const read = (path: string, asked: URLSearchParams): unknown => {
		if (path === "/version") return { version: "9.3.1" };
		if (path === "/cluster/status") return [{ type: "cluster", name: "lab", quorate: 1 }];
		if (path === "/cluster/tasks")
			return [...tasks].map(([upid, status]) => {
				const [, node, , , , type, id] = upid.split(":");
				return { upid, node, type, id, user: TOKEN_ID, starttime: 1_798_000_000, endtime: 1_798_000_001, status };
			});
		if (path === "/cluster/resources")
			return [
				{
					type: "node",
					node: "pve",
					status: "online",
					cpu: 0.25,
					maxcpu: 4,
					mem: 4e9,
					maxmem: 16e9,
					uptime: 90_000,
				},
				{ type: "node", node: "spare", status: "offline" },
				...[...guests].map(([vmid, { type, name, unnamed, listed, template }]) => ({
					type,
					vmid,
					...(unnamed ? {} : { name }),
					template,
					node: "pve",
					status: listed,
					tags: "prod;web",
					cpu: 0.5,
					maxcpu: 2,
					mem: 1e9,
					maxmem: 2e9,
				})),
				{
					...{ type: "storage", storage: "nas", node: "pve", shared: 1, status: "available", disk: 1, maxdisk: 2 },
					content: "backup,iso",
				},
				{ type: "storage", storage: "nas", node: "spare", shared: 1, status: "unknown" },
				{ type: "sdn", sdn: "localnetwork", node: "pve" },
			];
		if (path === "/access/permissions") return { "/vms": { "VM.Audit": 1, "VM.PowerMgmt": 1 } };
		if (path === "/nodes/pve/storage/nas/content")
			return [
				{ volid: "nas:backup/old", vmid: 101, ctime: 1_797_000_000, size: 10, notes: "before" },
				{ volid: "nas:backup/new", vmid: 101, ctime: 1_798_000_000, size: 20, protected: 1 },
			];
		if (path.endsWith("/rrddata"))
			return [
				{ time: 1_798_000_000 },
				{ time: 1_798_000_060, cpu: 0.5, mem: 1e9, maxmem: 2e9, netin: 10, netout: 5 },
			];
		const taskAt = /^\/nodes\/pve\/tasks\/([^/]+)\/(status|log)$/.exec(path);
		if (taskAt !== null) {
			const exitstatus = tasks.get(decodeURIComponent(taskAt[1] ?? ""));
			return taskAt[2] === "status" ? { status: "stopped", exitstatus } : logOf(`TASK ${exitstatus}`, asked);
		}
		const guestAt = /^\/nodes\/pve\/(?:qemu|lxc)\/(\d+)(\/.*)$/.exec(path);
		const guest = guests.get(Number(guestAt?.[1]));
		if (guest === undefined) return undefined;
		if (guestAt?.[2] === "/status/current") {
			const paused = guest.status === "paused";
			return { status: paused ? "running" : guest.status, qmpstatus: guest.status, cpus: 2, cpu: 0.1, mem: 5e8 };
		}
		if (guestAt?.[2] === "/config")
			return {
				[guest.type === "lxc" ? "hostname" : "name"]: guest.name,
				scsi0: "nas:101/disk",
				ide2: "none,media=cdrom",
			};
		if (guestAt?.[2] === "/agent/exec-status") return { exited: 1, exitcode: 0, "out-data": "hello\n" };
		return [
			...guest.snapshots.map((each, index) => ({ ...each, snaptime: 1_798_000_000 + index })),
			{ name: "current", description: "You are here!", parent: guest.snapshots.at(-1)?.name },
		];
	};

	const handle = async (request: IncomingMessage, response: ServerResponse) => {
		const method = request.method ?? "";
		const path = (request.url ?? "").replace(/^\/api2\/json/, "").replace(/\?.*$/, "");
		requests.push(`${method} ${path}`);
		let body = "";
		for await (const chunk of request) body += chunk;
		const answer = (status: number, words: string, data: unknown) => {
			response.writeHead(status, words, { "Content-Type": "application/json" });
			response.end(JSON.stringify(data));
		};
		if (request.headers.authorization !== `PVEAPIToken=${TOKEN_ID}=${SECRET}`)
			return answer(401, "authentication failure", { data: null });
		if ([...forbid].some((each) => path.startsWith(each)))
			return answer(403, "Permission check failed (/, Sys.Audit)", { data: null });
		if ([...hang].some((each) => path.startsWith(each))) return;
		if (path === "/nodes/pve/journal") {
			// Zipped whoever asks, as Proxmox does here.
			response.writeHead(200, { "Content-Type": "application/json", "Content-Encoding": "gzip" });
			return response.end(gzipSync(JSON.stringify({ data: ["s=0a;i=1", "a line", "s=0a;i=2"] })));
		}
		if (method === "GET") {
			const data = read(path, new URL(request.url ?? "", "https://pve").searchParams);
			return data === undefined ? answer(500, "no such guest", { data: null }) : answer(200, "OK", { data });
		}
		const sent = new URLSearchParams(body);
		form = Object.fromEntries([...new Set(sent.keys())].map((key) => [key, sent.getAll(key).join("|")]));
		if (path === "/nodes/pve/vzdump") return answer(200, "OK", { data: task("vzdump", Number(form.vmid)) });
		if (path.endsWith("/agent/exec")) return answer(200, "OK", { data: { pid: 7 } });
		if (path.endsWith("/config") || path === "/pools") return answer(200, "OK", { data: null });
		const at = /^\/nodes\/pve\/(?:qemu|lxc)\/(\d+)(\/.*)$/.exec(path);
		const vmid = Number(at?.[1]);
		const guest = guests.get(vmid);
		if (at === null || guest === undefined) return answer(500, "no such guest", { data: null });
		return answer(200, "OK", { data: change(method, guest, vmid, at[2] ?? "", sent) });
	};

	const server = createServer({ key, cert }, (request, response) => void handle(request, response));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		// An address: the server is there (`listen` resolved), on TCP.
		url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`,
		fingerprint: new X509Certificate(cert).fingerprint256,
		guests,
		requests,
		lastForm: () => form,
		changes: () => requests.filter((each) => !each.startsWith("GET ")),
		forbid,
		hang,
		close: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

/** The part asked for of a log of 6000 lines, which `last` ends. */
function logOf(last: string, asked: URLSearchParams) {
	const start = Number(asked.get("start") ?? 0);
	const all = Array.from({ length: 6_000 }, (_, at) => ({ n: at + 1, t: at === 5_999 ? last : `line ${at + 1}` }));
	return all.slice(start, start + Number(asked.get("limit") ?? 50));
}

/** A new self-signed certificate and its key, made by openssl: none is kept in the repository. */
function selfSigned(): { readonly key: Buffer; readonly cert: Buffer } {
	const folder = mkdtempSync(join(tmpdir(), "proxmox-test-"));
	try {
		const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-days",
				"2",
				"-subj",
				"/CN=pve",
				"-keyout",
				key,
				"-out",
				cert,
			],
			{ stdio: "ignore" },
		);
		return { key: readFileSync(key), cert: readFileSync(cert) };
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}
