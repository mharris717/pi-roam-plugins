// The workflow table by itself: every one does something, its help matches what it takes, arguments are checked before
// anyone is asked, and a raw path can't be written so that it dodges the rules.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OWN_NAMES } from "../run.ts";
import {
	capabilities,
	checkFields,
	type Fields,
	rawRequest,
	WORKFLOW_NAMES,
	workflowHelp,
	workflowOf,
} from "../workflows.ts";

const call = (name: string, fields: Fields) => workflowOf(name).call?.(checkFields(name, fields), "/nodes/a/qemu/100");

describe("workflows", () => {
	it("each do one thing, and say what they do when they ask a person", () => {
		for (const name of WORKFLOW_NAMES) {
			const { change, call, changes, order, risk } = workflowOf(name);
			const ways = [change !== undefined, call !== undefined, OWN_NAMES.includes(name)];
			assert.equal(ways.filter(Boolean).length, 1, `${name} has one way to run`);
			assert.equal(changes, order !== undefined, `${name} has an order exactly when it changes something`);
			if (!changes) assert.ok(change === undefined && risk === undefined, `${name} only reads`);
		}
	});

	it("are found by category and words, and explained", () => {
		assert.equal(capabilities(undefined, undefined).length, WORKFLOW_NAMES.length);
		assert.deepEqual(
			capabilities("lxc", "snapshot").map(({ workflow, asks }) => [workflow, asks]),
			[
				["lxc.snapshot.list", false],
				["lxc.snapshot.create", true],
				["lxc.snapshot.rollback", true],
				["lxc.snapshot.delete", true],
			],
		);
		const help = workflowHelp("backup.create");
		assert.deepEqual(
			[help.required.map(({ name }) => name), help.optional.map(({ name }) => name)],
			[
				["vmid", "storage"],
				["mode", "compress", "description"],
			],
		);
		assert.throws(() => workflowHelp("vm.explode"), /no workflow vm\.explode.*vm\.start/);
		assert.throws(() => workflowHelp("constructor"), /no workflow/);
	});

	it("refuse what they don't know, lack or can't read, all at once", () => {
		assert.throws(
			() => checkFields("vm.clone", { vmid: "101", colour: "red" }),
			/no field colour; it needs newid; vmid must be a whole number.*Its fields: vmid, newid, name/,
		);
		assert.throws(() => checkFields("vm.create", { node: "a/../b", vmid: 100 }), /node isn't written/);
		assert.throws(() => checkFields("vm.create", { node: "a", vmid: 100, config: { x: {} } }), /config must be/);
	});

	it("come to the call Proxmox takes", () => {
		assert.deepEqual(call("backup.restore", { node: "a", backup_volid: "nas:backup/vzdump-lxc-1.tar", vmid: 300 }), {
			...{ method: "POST", path: "/nodes/a/lxc" },
			params: {
				...{ vmid: 300, storage: undefined, force: undefined },
				...{ ostemplate: "nas:backup/vzdump-lxc-1.tar", restore: true },
			},
		});
		// What a person read as the guest's number can't be replaced from `config`.
		const made = call("vm.create", { node: "a", vmid: 300, config: { vmid: 100, scsi0: "nas:8" } });
		assert.deepEqual([made?.params?.vmid, made?.params?.scsi0], [300, "nas:8"]);
		assert.throws(() => call("vm.disk.detach", { vmid: 100, disk: "unused0" }), /detached already/);
	});
});

describe("a raw request", () => {
	const rule = (method: string, path: string) => rawRequest(method, path).rule;

	it("reads freely, and asks before it changes or pries", () => {
		assert.deepEqual(rawRequest("GET", "/api2/json/nodes//pve/status"), {
			...{ path: "/nodes/pve/status", rule: "free", why: "" },
		});
		assert.equal(rule("PUT", "/nodes/pve/qemu/101/config"), "ask");
		for (const path of [
			"/nodes/pve/qemu/101/agent/file-read",
			"/nodes/pve/qemu/1/cloudinit/dump",
			"/nodes/pve/scan/nfs",
		])
			assert.equal(rule("GET", path), "ask", path);
	});

	it("never opens a console or access control, however the path is written", () => {
		const cases: readonly (readonly [string, string])[] = [
			["POST", "/nodes/pve/qemu/101/termproxy"],
			["POST", "/nodes/pve/qemu/101/%74ermproxy"],
			["GET", "/nodes/pve/vncwebsocket"],
			["POST", "/nodes/pve/execute"],
			["POST", "access/ticket"],
			["PUT", "//access/acl"],
			["PUT", "/%61ccess/acl"],
		];
		for (const [method, path] of cases) assert.equal(rule(method, path), "refused", path);
		for (const path of ["/pools/../access/acl", "/pools/%2e%2e/access", "/a%2fb", "/a?b=c", "/", "/%zz"])
			assert.throws(() => rawRequest("PUT", path), /path/i, path);
	});
});
