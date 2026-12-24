// Worker facet for `rcarmo.proxmox`: the agents' tools in the kind's code-mode namespace `rcarmo__proxmox__cluster`.
// Five small tools reach everything step by step: `discover` a cluster, find a workflow with `capabilities`, read its
// fields with `workflow_help`, run it with `workflow`; `request` calls the API for what no workflow does. The token
// stays on the server. Reading is free. A change waits for a person: the gate raises `ChangeRequest` from the call,
// parks it until that settles, and lets it run only as the person read it. The server checks the same request again,
// and that whoever approved may operate the cluster, before anything reaches Proxmox.
import {
	agentTool,
	type Context,
	defineFacet,
	described,
	isChordError,
	type JsonValue,
	obj,
	oneOf,
	opt,
	type PersonId,
	type RequestId,
	str,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Act,
	type Approvers,
	type ChangeQuestion,
	ChangeRequest,
	ClusterId,
	ClusterKind,
	Fields,
	Json,
} from "./contract.ts";
import { proxmoxPlugin } from "./plugin.ts";
import {
	BadCall,
	capabilities,
	checkFields,
	type Fields as Given,
	rawRequest,
	workflowHelp,
	workflowOf,
} from "./workflows.ts";

/** Where a cluster's id comes from, as the tools' descriptions say it. */
const CLUSTER_FROM = `\`cluster\` from ${agentTool(Workspace.name, "things")}`;

/** Taken because the other tools need it. */
const ANY_CLUSTER = described(ClusterId, "Not needed: the same for every cluster");

/** What the tools that change things say of the gate. */
const ASKS =
	"What changes anything waits until a person approves it; a refusal comes back as an error, so don't try again unasked.";

const RESULT =
	"A change answers Proxmox's task: `state` done, failed (`detail` says why) or running (follow its `upid` with workflow task.wait).";

/** The tools whose calls can change things, by installed name, each with what its arguments ask for. */
const ACTS = new Map<string, (args: Given) => Act>([
	[agentTool(ClusterKind.name, "workflow"), workflowAct],
	[agentTool(ClusterKind.name, "request"), requestAct],
]);

/** What the gate asked about in a call's task: the request, and the question a person reads in it. */
type Asked = { readonly request: RequestId; readonly question: ChangeQuestion };

/** The memo of a call's task holding its `Asked`. */
const ASKED = proxmoxPlugin.id("asked");

export default defineFacet((_host, self) => {
	thingTools(self, ClusterKind, {
		description:
			"Proxmox VE clusters: nodes, virtual machines, containers, storage, snapshots, backups, metrics and commands in guests.",
		tools: () => [discover(), capabilitiesTool(), help(), workflow(), request()],
		hooks: [GATE],
	});
});

/** rcarmo__proxmox__cluster__discover: what a cluster is, how it stands and what can be done with it. */
function discover() {
	return defineTool({
		name: "discover",
		description:
			"Start here: how a Proxmox cluster stands now, its nodes and storages, how many guests it has, and what its token " +
			`and its people let you do (${CLUSTER_FROM}). Then find what to run with \`capabilities\`.`,
		parameters: obj({ cluster: ClusterId }),
		structuredOutputSchema: Json,
		replay: "safe",
		execute: async ({ cluster }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const held = await getThingWith(ClusterKind, cluster, "read", ctx);
					await held.refresh(ctx);
					const [status, overview] = [held.status.value, held.overview.value];
					const count = (state: string) => overview?.guests.filter((guest) => guest.status === state).length ?? 0;
					const token = status.kind === "online" ? await held.tokenMay({}, ctx) : undefined;
					return {
						status,
						...(token === undefined ? {} : { tokenMay: token }),
						changes:
							held.agentAccess.value === "ask" ? "a person approves each one" : "none: agents may only read",
						...(overview === null
							? {}
							: {
									name: overview.cluster,
									version: overview.version,
									quorate: overview.quorate,
									nodes: overview.nodes.map(({ name, online }) => ({ name, online })),
									storages: overview.storages.map(({ name, node, type, available }) => ({
										...{ name, type, available },
										...(node === "" ? { shared: true } : { node }),
									})),
									guests: {
										all: overview.guests.length,
										running: count("running"),
										stopped: count("stopped"),
									},
								}),
					};
				}, context),
			),
	});
}

/** rcarmo__proxmox__cluster__capabilities: the workflows, one line each. */
function capabilitiesTool() {
	return defineTool({
		name: "capabilities",
		description:
			"Lists the named Proxmox workflows, one line each; `asks` marks those a person must approve. Narrow it with `category` or words to `search` for.",
		parameters: obj({
			category: opt(oneOf("cluster", "node", "storage", "backup", "vm", "guest-agent", "lxc", "task", "metrics")),
			search: opt(str({ max: 100 })),
			cluster: opt(ANY_CLUSTER),
		}),
		structuredOutputSchema: Json,
		replay: "safe",
		subject: ({ category }) => ({ category: category ?? null }),
		execute: async ({ category, search }) => answered(capabilities(category, search)),
	});
}

/** rcarmo__proxmox__cluster__workflow_help: one workflow's fields and risks. */
function help() {
	return defineTool({
		name: "workflow-help",
		description:
			"Explains one Proxmox workflow: its required and optional `fields`, what it risks and how best to use it.",
		parameters: obj({
			workflow: described(str({ max: 60 }), "A name from capabilities, such as vm.restart"),
			cluster: opt(ANY_CLUSTER),
		}),
		structuredOutputSchema: Json,
		replay: "safe",
		subject: ({ workflow }) => ({ workflow: workflow ?? null }),
		execute: async ({ workflow }) => answered(workflowHelp(workflow)),
	});
}

/** rcarmo__proxmox__cluster__workflow: runs a named workflow. */
function workflow() {
	return defineTool({
		name: "workflow",
		description:
			"Runs a named Proxmox workflow, such as guest.list, vm.restart, vm.snapshot.create, vm.agent.exec, backup.create or metrics.vm. " +
			`Read workflow_help before the first use of one. ${ASKS} ${RESULT} (${CLUSTER_FROM}.)`,
		parameters: obj({
			cluster: ClusterId,
			workflow: str({ max: 60 }),
			fields: opt(described(Fields, "By the names workflow_help gives, such as { vmid: 101 }")),
		}),
		structuredOutputSchema: Json,
		subject: ({ workflow }) => ({ workflow: workflow ?? null }),
		execute: async (args, api, context) => {
			const act = workflowAct(args);
			if (asks(act)) return answered(await doAsked(await api.memo<Asked>(ASKED, context), context));
			const { workflow, fields } = act;
			return answered(
				await chord(
					async (ctx) =>
						(await getThingWith(ClusterKind, args.cluster, "read", ctx)).look({ workflow, fields }, ctx),
					context,
				),
			);
		},
	});
}

/** rcarmo__proxmox__cluster__request: one raw call of the API. */
function request() {
	return defineTool({
		name: "request",
		description:
			"Escape hatch: one call of the Proxmox VE API for what no workflow does. `path` is below /api2/json, such as " +
			`/nodes/pve/network; \`params\` are the query of a GET and the form of the rest. ${ASKS} Consoles, tickets and access control are never open. (${CLUSTER_FROM}.)`,
		parameters: obj({
			cluster: ClusterId,
			method: opt(described(oneOf("GET", "POST", "PUT", "DELETE"), "GET when left out")),
			path: str({ min: 1, max: 1000 }),
			params: opt(Fields),
		}),
		structuredOutputSchema: Json,
		subject: ({ path }) => ({ path: path ?? null }),
		execute: async (args, api, context) => {
			const act = requestAct(args);
			if (asks(act)) return answered(await doAsked(await api.memo<Asked>(ASKED, context), context));
			return answered(
				await chord(
					async (ctx) => (await getThingWith(ClusterKind, args.cluster, "operate", ctx)).run({ act }, ctx),
					context,
				),
			);
		},
	});
}

function workflowAct({ workflow, fields }: Given): Extract<Act, { kind: "workflow" }> {
	return { kind: "workflow", workflow: String(workflow), fields: (fields ?? {}) as Record<string, JsonValue> };
}

function requestAct({ method, path, params }: Given): Extract<Act, { kind: "request" }> {
	return {
		kind: "request",
		method: (method ?? "GET") as "GET",
		path: String(path),
		params: (params ?? {}) as Record<string, JsonValue>,
	};
}

/** Whether a person is asked first; throws `BadCall` for what can't be run at all. */
function asks(act: Act): boolean {
	if (act.kind === "workflow") {
		checkFields(act.workflow, act.fields);
		return workflowOf(act.workflow).changes;
	}
	const { rule, why } = rawRequest(act.method, act.path);
	if (rule === "refused") throw new BadCall(why);
	return rule === "ask";
}

/** Does what the gate asked a person about, never what the call's arguments say by then. */
async function doAsked(asked: Asked | undefined, context: Context): Promise<JsonValue> {
	if (asked === undefined) throw new Error("proxmox: no person was asked about this change");
	const { cluster, act, guest } = asked.question;
	return chord(async (ctx) => {
		const held = await getThingWith(ClusterKind, cluster, "operate", ctx);
		return held.run({ act, ...(guest === null ? {} : { guest: guest.name }), approval: asked.request }, ctx);
	}, context);
}

/** The gate on the two tools that can change things: asks a person, waits, and passes only a yes for what they read. */
const GATE = hook(ToolTask, {
	beforeTool: async (call, api, context) => {
		const actOf = ACTS.get(call.name);
		if (actOf === undefined) return undefined;
		const cluster = call.arguments.cluster as ClusterId;
		const act = actOf(call.arguments);
		try {
			if (!asks(act)) return undefined;
		} catch (error) {
			if (error instanceof BadCall) return { block: error.message };
			throw error;
		}
		const asked = await api.memo<Asked>(ASKED, context);
		if (asked !== undefined) {
			const { question } = asked;
			if (question.cluster !== cluster || !same(question.act, act))
				return { block: "The change differs from the one a person was asked about." };
			const settled = await api.readSignal(RequestSettled, asked.request, context);
			if (settled?.kind === "value") return approved(settled.value) ? undefined : { block: refusal(settled.value) };
		}
		const question = asked?.question ?? (await questionOf(cluster, act, context));
		if (typeof question === "string") return { block: question };
		// Raised from the call it gates; the same call raises the same request again.
		const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
		const raise = (to?: PersonId[]) =>
			raiseAsAgents(
				ChangeRequest,
				{
					input: question,
					why: "The agent wants to change something in this Proxmox cluster.",
					...(to === undefined ? {} : { to }),
				},
				withRequestInvocation(gated, context),
			);
		let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
		try {
			// Only those whose yes counts: anyone else's would use the request up.
			receipt = asked === undefined ? await raiseTo(await approversOf(cluster, context), raise) : await raise();
		} catch (error) {
			if (error instanceof NobodyToAsk) return { block: error.message };
			// The plugin is reloading: wait on the request already asked.
			if (asked === undefined) throw error;
			return { sleep: { signals: [RequestSettled.key(asked.request)] } };
		}
		if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, question }, context);
		if (receipt.status !== "open" && receipt.status !== "resolved") return { block: refusal(receipt) };
		return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
	},
});

/** Nobody whose yes would count can answer in this session. */
class NobodyToAsk extends Error {}

function approversOf(cluster: ClusterId, context: Context): Promise<Approvers> {
	return chord(async (ctx) => (await getThingWith(ClusterKind, cluster, "operate", ctx)).approvers({}, ctx), context);
}

/** Raises to everyone who can approve. Pi refuses a mix with owners who have no role of their own there: then without. */
async function raiseTo<T>({ people, owners }: Approvers, raise: (to: PersonId[]) => Promise<T>): Promise<T> {
	if (people.length + owners.length === 0)
		throw new NobodyToAsk("Nobody in this session may operate this Proxmox cluster, so nobody can approve this.");
	if (people.length === 0 || owners.length === 0) return raise([...people, ...owners]);
	try {
		return await raise([...people, ...owners]);
	} catch (error) {
		if (!isChordError(error) || error.code !== "invalid") throw error;
		return raise([...people]);
	}
}

/** What to ask a person about `act`, or why nobody is asked: the cluster or guest can't take it anyway. */
function questionOf(cluster: ClusterId, act: Act, context: Context): Promise<ChangeQuestion | string> {
	return chord(async (ctx) => {
		const held = await getThingWith(ClusterKind, cluster, "operate", ctx);
		if (held.agentAccess.value === "readonly") return "Agents may only read this Proxmox cluster.";
		await held.refresh(ctx);
		const status = held.status.value;
		if (status.kind !== "online")
			return `The Proxmox cluster can't be reached now${status.kind === "failed" ? `: ${status.detail}` : "."}`;
		const about = { cluster, clusterName: held.name.value, act };
		const wanted = act.kind === "workflow" ? workflowOf(act.workflow).guest : undefined;
		if (act.kind === "request") return { ...about, guest: null };
		const guest = held.overview.value?.guests.find((each) => each.vmid === act.fields.vmid);
		if (wanted === undefined) {
			// A guest that would be replaced is named; any other number is for one still to be made.
			if (act.fields.overwrite !== true || guest === undefined) return { ...about, guest: null };
			const { vmid, type, node, name } = guest;
			return { ...about, guest: { vmid, name, type, node } };
		}
		if (guest === undefined) return `There is no virtual machine or container ${act.fields.vmid} in this cluster.`;
		const { vmid, type, node, name } = guest;
		if (wanted !== "guest" && wanted !== type)
			return `${vmid} (${name}) is a ${type === "lxc" ? "container: use an lxc" : "virtual machine: use a vm"} workflow.`;
		return { ...about, guest: { vmid, name, type, node } };
	}, context);
}

function same(a: Act, b: Act): boolean {
	return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

/** `value` with every object's keys in one order. */
function sorted(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sorted);
	if (typeof value !== "object" || value === null) return value;
	return Object.fromEntries(
		Object.entries(value)
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([key, each]) => [key, sorted(each)]),
	);
}

function approved({ status, result }: RequestSettledValue): boolean {
	return status === "resolved" && isAllow(result);
}

function isAllow(result: JsonValue | undefined): boolean {
	return typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}

/** What the agent is told when its change won't be made. */
function refusal({ status }: { readonly status: string }): string {
	if (status === "expired") return "Nobody approved this change in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this change. Don't try it again unless they ask for it.";
}
