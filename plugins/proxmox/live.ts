// A cluster's connection on the server: what is kept of it, and one shared reader per cluster (`ClusterLive`) that
// reads Proxmox every few seconds while anyone has the cluster open, whoever and however many they are, and never
// otherwise. The token's secret stays in Pi's vault and is read for one use at a time.
import {
	awaitWithContext,
	type Context,
	type Ctx,
	epochNow,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type Reference,
	type Static,
	sleep,
	str,
	union,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { readOverview } from "./cluster.ts";
import { AgentAccess, ClusterId, ClusterKind, Overview, Status, Vmid } from "./contract.ts";
import { proxmoxPlugin } from "./plugin.ts";
import { PveClient, PveError } from "./pve.ts";

const POLL_MS = 10_000;
/** While a Proxmox task runs: its end changes the guests. */
const POLL_BUSY_MS = 3_000;
const POLL_FAILED_MS = 30_000;
/** How long the cluster is held before it is read, unless someone asks for a reading. */
const FIRST_READ_MS = 300;
/** How long a changed guest is read by itself: Proxmox's own list takes about ten seconds to follow. */
const FRESH_MS = 30_000;
/** How long a guest that didn't answer is not asked again, but shown as listed. */
const SILENT_MS = 120_000;

/** What a cluster keeps: its server and token (`secret` is the vault's handle, never the value), and agents' access. */
export const Settings = obj({
	url: str(),
	tokenId: str(),
	fingerprint: str(),
	secret: str(),
	agentAccess: AgentAccess,
});
export type Settings = Static<typeof Settings>;

const NO_SETTINGS: Settings = { url: "", tokenId: "", fingerprint: "", secret: "", agentAccess: "ask" };

export const ClusterSettings = proxmoxPlugin.thingValue(ClusterKind, "settings", {
	version: 1,
	schema: Settings,
	empty: NO_SETTINGS,
});

/** Cluster `cluster` as read now and again while it is held. */
export const ClusterLive = proxmoxPlugin.local("live", {
	version: 1,
	params: { cluster: ClusterId },
	members: {
		status: Status,
		overview: union([Overview, nul()]),
		/** Reads the cluster again; answers once a reading begun after the call ended, well or not. */
		refresh: method(),
		/** Reads the cluster again as `refresh` does, after a change to guest `vmid`: its state as it is now. */
		changed: method(obj({ vmid: Vmid })),
	},
});

/** Serves `ClusterLive` on `host`. */
export function serveLive(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ClusterLive, ({ cluster }, self) => {
		const settings = ClusterSettings.at(self, cluster);
		const secrets = self.get(Secrets, {});
		const status = self.writable<Status>({ kind: "connecting" });
		const overview = self.writable<Overview | null>(null);
		let requested = Promise.withResolvers<void>();
		let ended = Promise.withResolvers<void>();
		// The connection the shown overview is of: another one's never shows beside a new address.
		let shownOf = "";

		// The guests changed lately, and until when each is read by itself.
		const fresh = new Map<number, number>();
		/** Those that didn't answer, and until when they aren't asked. */
		const silent = new Map<number, number>();

		const read = async (context: Context): Promise<number> => {
			const now = settings.value.value;
			const connection = JSON.stringify([now.url, now.tokenId, now.fingerprint, now.secret]);
			if (connection !== shownOf) {
				shownOf = connection;
				overview.set(null);
				status.set(now.secret === "" ? { kind: "unconfigured" } : { kind: "connecting" });
			}
			if (now.secret === "") return POLL_FAILED_MS;
			try {
				for (const [vmid, until] of fresh) if (until < Date.now()) fresh.delete(vmid);
				for (const [vmid, until] of silent) if (until < Date.now()) silent.delete(vmid);
				const next = await readOverview(
					await clientOf(secrets, cluster, now, context),
					new Set([...fresh.keys()].filter((vmid) => !silent.has(vmid))),
					(vmid) => silent.set(vmid, Date.now() + SILENT_MS),
				);
				overview.set(next);
				if (status.value.kind !== "online") status.set({ kind: "online" });
				return fresh.size > 0 || next.tasks.some((task) => task.endedAt === null) ? POLL_BUSY_MS : POLL_MS;
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				status.set({
					kind: "failed",
					problem: error instanceof PveError ? error.problem : "error",
					detail: error instanceof PveError ? error.message : "The connection's token can't be read",
					at: epochNow(),
				});
				return POLL_FAILED_MS;
			}
		};

		self.on(settings.value, () => requested.resolve());
		self.onLive(async (ctx) => {
			// Whoever holds the cluster for one call is gone again by then, and needs no reading of all of it.
			await Promise.race([sleep(FIRST_READ_MS, ctx), requested.promise]);
			for (;;) {
				const done = ended;
				requested = Promise.withResolvers<void>();
				ended = Promise.withResolvers<void>();
				const wait = await read(ctx);
				done.resolve();
				const { context, cancel } = withCancel(ctx);
				await Promise.race([sleep(wait, context).catch(() => {}), requested.promise]);
				cancel();
				ctx.abortSignal?.throwIfAborted();
			}
		});

		/** Waits for a reading that begins after this call. */
		const refresh = async (context: Context): Promise<null> => {
			// `ended` is the next reading's: one under way began before this call.
			const next = ended.promise;
			requested.resolve();
			await awaitWithContext(next, context);
			return null;
		};

		return {
			status: self.derive([status], ([now]) => now),
			overview: self.derive([overview], ([now]) => now),
			refresh,
			changed: ({ vmid }, ctx) => {
				fresh.set(vmid, Date.now() + FRESH_MS);
				return refresh(ctx);
			},
		};
	});
}

/** A client of the server and token `settings` keeps, its secret read from the vault for it. */
export async function clientOf(
	secrets: Reference<typeof Secrets>,
	cluster: ClusterId,
	settings: Settings,
	context: Context,
): Promise<PveClient> {
	const { url, tokenId, fingerprint } = settings;
	const secret = await withSecret(
		secrets,
		{ thing: cluster, token: settings.secret },
		(bytes) => new TextDecoder().decode(bytes),
		context,
	);
	return new PveClient({ url, tokenId, fingerprint, secret }, context.abortSignal);
}

/** Keeps `secret` in the vault for `cluster`; its handle. */
export async function keepSecret(cluster: ClusterId, secret: string, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	const value = new TextEncoder().encode(secret);
	try {
		return await (await ctx.get(Secrets, {})).put({ thing: cluster, value }, ctx);
	} finally {
		value.fill(0);
	}
}

/** Forgets a kept secret (`""`: none). One already gone is fine: nothing names it any more. */
export async function dropSecret(cluster: ClusterId, token: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	if (token === "") return;
	await (await ctx.get(Secrets, {})).remove({ thing: cluster, token }, ctx).catch(() => undefined);
}
