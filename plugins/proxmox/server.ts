// Server facet for `rcarmo.proxmox`: a cluster's object for one caller, its connection, and the rule for agents. An
// agent's change is made only while the cluster lets agents ask, and only with a request that a person who may operate
// this cluster said yes to: whoever may answer in a session isn't enough.
import {
	type Caller,
	type Ctx,
	callerKeyOf,
	defineFacet,
	forbidden,
	invalid,
	type JsonValue,
	type PersonId,
	type PiRoamPrincipal,
	PluginError,
	type RequestId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	OwnerAccess,
	RequestOutcomeOf,
	RolePersons,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	ChangeRefused,
	makeChange,
	readBackups,
	readMetrics,
	readSnapshots,
	readTask,
	readTokenMay,
	tryConnection,
} from "./cluster.ts";
import { type Act, type Approvers, ChangeRequest, type ClusterId, ClusterKind } from "./contract.ts";
import { ClusterLive, ClusterSettings, clientOf, dropSecret, keepSecret, serveLive } from "./live.ts";
import { messages } from "./messages.ts";
import { isSecret, isTokenId, PveClient, PveError, parseAddress, parseFingerprint, readCertificate } from "./pve.ts";
import { asksFor, perform } from "./run.ts";
import { BadCall } from "./workflows.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [ChangeRequest]);
	serveLive(host);
	thingServer(host, ClusterKind, {
		values: [ClusterSettings],
		implement: ({ thing, workspace, caller, self }) => {
			const settings = ClusterSettings.at(self, thing);
			const secrets = self.get(Secrets, {});
			/** The shared reader, held for one call. */
			const live = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(ClusterLive, { cluster: thing });
			/** Runs `use` with the cluster's client; what fails is told in words. */
			const withClient = async <T>(use: (pve: PveClient) => Promise<T>, ctx: Ctx<PiRoamPrincipal>): Promise<T> => {
				const now = settings.value.value;
				if (now.secret === "")
					throw invalid("args", "proxmox: this cluster has no connection yet", {
						message: messages.message("notConfigured"),
					});
				return told(async () => use(await clientOf(secrets, thing, now, ctx)));
			};
			return {
				status: () => self.get(ClusterLive, { cluster: thing }).status,
				overview: () => self.get(ClusterLive, { cluster: thing }).overview,
				agentAccess: () => self.derive([settings.value], ([now]) => now.agentAccess),
				connection: () =>
					self.derive([settings.value], ([{ url, tokenId, fingerprint }]) => ({ url, tokenId, fingerprint })),
				refresh: async (ctx) => (await live(ctx)).refresh(ctx),
				snapshots: ({ vmid }, ctx) => withClient((pve) => readSnapshots(pve, vmid), ctx),
				task: ({ upid }, ctx) => withClient((pve) => readTask(pve, upid), ctx),
				backups: ({ vmid }, ctx) => withClient((pve) => readBackups(pve, { vmid }), ctx),
				metrics: (asked, ctx) => withClient((pve) => readMetrics(pve, asked), ctx),
				tokenMay: (_, ctx) => withClient(readTokenMay, ctx),
				approvers: (_, ctx) => approversOf({ workspace, cluster: thing }, ctx),
				look: ({ workflow, fields }, ctx) => {
					const act: Act = { kind: "workflow", workflow, fields };
					return withClient((pve) => {
						if (asksFor(act)) throw new BadCall(`${workflow} changes things: it isn't one to look with.`);
						return perform(pve, act, undefined, ctx);
					}, ctx);
				},
				change: async (asked, ctx) => {
					if (caller.kind === "agent")
						throw forbidden("proxmox: agents change guests through `run`, which a person approves", {
							message: messages.message("approvalRefused"),
						});
					const result = await withClient((pve) => makeChange(pve, asked, ctx), ctx);
					// Shows what changed at once, to everyone; how that reading goes is `status`'s to say.
					await (await live(ctx)).changed({ vmid: asked.vmid }, ctx);
					return result;
				},
				run: async ({ act, guest, approval }, ctx) => {
					const changes = await told(async () => asksFor(act));
					if (changes && caller.kind === "agent") {
						if (settings.value.value.agentAccess === "readonly")
							throw forbidden("proxmox: agents may only read this cluster", {
								message: messages.message("agentsReadOnly"),
							});
						await checkApproval({ workspace, cluster: thing, approval }, ctx);
					}
					const result = await withClient((pve) => perform(pve, act, guest, ctx), ctx);
					if (changes) {
						const vmid = act.kind === "workflow" ? act.fields.vmid : undefined;
						const reader = await live(ctx);
						await (typeof vmid === "number" ? reader.changed({ vmid }, ctx) : reader.refresh(ctx));
					}
					return result;
				},
				test: (_, ctx) => withClient(tryConnection, ctx),
				connect: async ({ url: typed, tokenId: typedToken, secret: typedSecret, fingerprint: typedPrint }, ctx) => {
					const url = parseAddress(typed);
					if (url === undefined) throw badField("badAddress", "that is no https address");
					const tokenId = typedToken.trim();
					if (!isTokenId(tokenId)) throw badField("badToken", "a token id reads user@realm!name");
					const secret = typedSecret.trim();
					if (!isSecret(secret)) throw badField("badSecret", "that is no token secret");
					let fingerprint = typedPrint.trim() === "" ? "" : parseFingerprint(typedPrint);
					if (fingerprint === undefined) throw badField("badFingerprint", "that is no SHA-256 fingerprint");
					if (fingerprint === "") {
						const { certificate, trusted } = await told(() => readCertificate(url, ctx.abortSignal));
						const now = settings.value.value;
						// The certificate trusted before needs no second look: only the token changes.
						if (!trusted && url === now.url && certificate.fingerprint === now.fingerprint)
							fingerprint = now.fingerprint;
						else if (!trusted) return { kind: "untrusted", certificate };
					}
					// Any valid token may read the version: this proves the token before it replaces one that works.
					await told(() => new PveClient({ url, tokenId, fingerprint, secret }, ctx.abortSignal).get("/version"));
					const kept = await keepSecret(thing, secret, ctx);
					const before = settings.value.value.secret;
					try {
						await settings.update((now) => ({ ...now, url, tokenId, fingerprint, secret: kept }), ctx);
					} catch (error) {
						await dropSecret(thing, kept, ctx);
						throw error;
					}
					await dropSecret(thing, before, ctx);
					return { kind: "connected" };
				},
				disconnect: async (ctx) => {
					const before = settings.value.value.secret;
					await settings.update((now) => ({ ...now, url: "", tokenId: "", fingerprint: "", secret: "" }), ctx);
					await dropSecret(thing, before, ctx);
					return null;
				},
				setAgentAccess: ({ access }, ctx) => settings.update((now) => ({ ...now, agentAccess: access }), ctx),
			};
		},
	});
});

/**
 * Refuses an agent's change unless `approval` was answered yes by a person who may operate `cluster` themselves. The
 * worker's gate raised it for exactly this call and compares what it runs with what the person read.
 */
async function checkApproval(
	{
		workspace,
		cluster,
		approval,
	}: { readonly workspace: WorkspaceId; readonly cluster: ClusterId; readonly approval: RequestId | undefined },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const refuse = (text: string) => forbidden(`proxmox: ${text}`, { message: messages.message("approvalRefused") });
	if (approval === undefined) throw refuse("an agent's change needs a person's approval");
	const outcome = (await ctx.get(RequestOutcomeOf, { request: approval })).outcome.value;
	if (outcome.kind !== "resolved" || !isYes(outcome.result)) throw refuse("no person approved this change");
	for (const { person, answer } of outcome.answers)
		if (isYes(answer) && (await mayApprove({ workspace, cluster, person }, ctx))) return;
	throw refuse("whoever approved this change may not operate the cluster themselves, so it was not made");
}

/** Everyone who can approve a change of `cluster` asked for in `workspace`, a session. */
async function approversOf(
	{ workspace, cluster }: { readonly workspace: WorkspaceId; readonly cluster: ClusterId },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Approvers> {
	// Everyone with a role anywhere: one on the cluster alone, or in a place above it, counts too.
	const persons = (await ctx.get(RolePersons, { workspace: "" as WorkspaceId })).persons.value;
	const found: Approvers = { people: [], owners: [] };
	for (const person of persons) {
		if (!(await mayApprove({ workspace, cluster, person }, ctx))) continue;
		const callerKey = callerKeyOf({ kind: "person", person });
		const { owner } = await ctx.get(OwnerAccess, { callerKey });
		found[owner.value ? "owners" : "people"].push(person);
	}
	return found;
}

/** Whether `person` may answer requests in `workspace` and operate `cluster` themselves. */
async function mayApprove(
	{
		workspace,
		cluster,
		person,
	}: { readonly workspace: WorkspaceId; readonly cluster: ClusterId; readonly person: PersonId },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const things = await ctx.get(Things, {});
	const approver: Caller = { kind: "person", person };
	const callerKey = callerKeyOf(approver);
	// Seen from a session below its place a cluster gives most people less than it gives them there: what they hold
	// it with in any place from the session up to its own counts.
	const session = await things.answerOf({ workspace, thing: workspace, callerKey }, ctx);
	// What answering a request takes there.
	if (session?.ticks.includes("request") !== true) return false;
	for (const from of [workspace, ...(session.above ?? [])]) {
		const held = await things.answerOf({ workspace: from, thing: cluster, callerKey }, ctx);
		if (held?.ticks.includes("operate")) return true;
	}
	return false;
}

function isYes(answer: JsonValue): boolean {
	return typeof answer === "object" && answer !== null && "allow" in answer && answer.allow === true;
}

/** Runs `call`; a failure of Proxmox or a refused change is thrown in words for agents (English) and people. */
async function told<T>(call: () => Promise<T>): Promise<T> {
	try {
		return await call();
	} catch (error) {
		if (error instanceof PveError)
			throw new PluginError(`proxmox-${error.problem}`, `proxmox: ${error.problem}: ${error.message}`, {
				message: messages.message(`problem_${error.problem}`, error.message),
			});
		// Also what a read says: nothing was to be changed.
		if (error instanceof ChangeRefused && error.reason === "gone")
			throw new PluginError("proxmox-gone", `proxmox: ${error.message}`, {
				message: messages.message("badCall", error.message),
			});
		if (error instanceof ChangeRefused)
			throw new PluginError(`proxmox-${error.reason}`, `proxmox: ${error.message}. Nothing was changed.`, {
				message: messages.message("changeRefused", error.message),
			});
		if (error instanceof BadCall)
			throw invalid("args", `proxmox: ${error.message}`, { message: messages.message("badCall", error.message) });
		throw error;
	}
}

function badField(key: "badAddress" | "badToken" | "badSecret" | "badFingerprint", text: string) {
	return invalid("args", `proxmox: ${text}`, { message: messages.message(key) });
}
