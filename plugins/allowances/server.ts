// Server facet for `rcarmo.allowances`: serves the owner-only `Allowances` remote contract,
// discovering configured `ModelProvider` Things across Pi Roam workspaces using the authenticated owner's `Ctx`
// (`RolePlaces`, `ThingsList`, `ModelProvider.contract`) and reading OAuth metadata via `ThingRecords` + `Secrets`.

import {
	type Context,
	type Ctx,
	defineFacet,
	type Host,
	idOf,
	type KindName,
	NO_KIND,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type PluginName,
	RolePlaces,
	type ThingId,
	ThingsList,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, ServerRuntime, ThingRecords } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { redactedAnswer } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { type AllowanceProvider, Allowances, isAllowanceProvider, RailPanelPreference } from "./contract.ts";
import { createAllowanceService, type ResolvedAllowanceCredential } from "./service.ts";

interface StoredSecretPayload {
	readonly type?: string;
	readonly access?: string;
	readonly refresh?: string;
	readonly expires?: number;
	readonly key?: string;
	readonly accountId?: string;
	readonly enterpriseUrl?: string;
	readonly gatewayUrl?: string;
	readonly gateway?: string;
}

interface DiscoveredProviderThing {
	readonly workspace: WorkspaceId;
	readonly provider: ProviderId;
	readonly kind: KindName;
	readonly name: string;
}

const SECRETS_OWNER = "pi.secrets" as PluginName;
/** Providers whose billing/allowance APIs only accept subscription OAuth tokens (not standard pay-per-token API keys). */
const OAUTH_ONLY = new Set<AllowanceProvider>(["openai", "openai-codex", "anthropic", "xai"]);
const EXPIRY_BUFFER_MS = 30_000;

async function listLiveWorkspaces(callCtx: Ctx<PiRoamPrincipal>): Promise<readonly WorkspaceId[]> {
	const ids = new Set<WorkspaceId>([PI_WORKSPACE]);
	try {
		const places = await callCtx.get(RolePlaces, {
			under: PI_WORKSPACE,
			kind: "",
			containers: true,
			makes: "",
			activity: false,
		});
		const listed = await until(places.list, () => true, callCtx);
		for (const row of listed.rows) ids.add(row.workspace);
	} catch {
		// Fall back to Global (`PI_WORKSPACE`) if workspace listing fails.
	}
	return [...ids];
}

async function discoverProviderThings(callCtx: Ctx<PiRoamPrincipal>): Promise<readonly DiscoveredProviderThing[]> {
	const workspaces = await listLiveWorkspaces(callCtx);
	const seen = new Set<ProviderId>();
	const found: DiscoveredProviderThing[] = [];

	for (const workspace of workspaces) {
		const things = await callCtx.get(ThingsList, { workspace, kind: NO_KIND, from: "here" }).catch(() => null);
		if (things === null) continue;
		const listed = await until(things.list, () => true, callCtx).catch(() => null);
		if (listed === null) continue;
		for (const row of listed.rows) {
			const provider = idOf(ModelProvider, row);
			if (provider === undefined || seen.has(provider)) continue;
			seen.add(provider);
			found.push({ workspace, provider, kind: row.kind, name: row.name });
		}
	}

	return found;
}

async function readSecretPayload(
	serverHost: Host<PiRoamPrincipal>,
	records: unknown,
	secrets: Parameters<typeof withSecret>[0],
	thing: ThingId,
	ctx: Context,
): Promise<StoredSecretPayload | null> {
	return serverHost.root(async (rootCtx) => {
		try {
			const recObj = records as {
				readonly records: {
					readonly ofThing: {
						page(
							args: { readonly owner: PluginName; readonly thing: ThingId },
							limit: number,
							context: Context,
						): Promise<{ readonly items: readonly { readonly token: string }[] }>;
					};
				};
			};
			const page = await recObj.records.ofThing.page({ owner: SECRETS_OWNER, thing }, 8, rootCtx);
			for (let idx = page.items.length - 1; idx >= 0; idx--) {
				const item = page.items[idx]!;
				const decoded = await withSecret(
					secrets,
					{ thing, token: item.token },
					(bytes) => JSON.parse(new TextDecoder("utf-8").decode(bytes)) as StoredSecretPayload,
					rootCtx,
				).catch(() => null);
				if (decoded !== null && typeof decoded === "object") return decoded;
			}
			return null;
		} catch {
			return null;
		}
	}, ctx);
}

async function resolveAccountsForCaller(
	callCtx: Ctx<PiRoamPrincipal>,
	serverHost: Host<PiRoamPrincipal>,
	records: unknown,
	secrets: Parameters<typeof withSecret>[0],
): Promise<readonly ResolvedAllowanceCredential[]> {
	const discovered = await discoverProviderThings(callCtx).catch(() => []);
	if (discovered.length === 0) return [];

	const resolved: ResolvedAllowanceCredential[] = [];
	for (const entry of discovered) {
		const providerRef = await callCtx
			.get(ModelProvider.contract, { workspace: entry.workspace, thing: entry.provider })
			.catch(() => null);
		if (providerRef === null) continue;

		const info = await until(providerRef.info, () => true, callCtx).catch(() => null);
		if (info === null || !isAllowanceProvider(info.providerType)) continue;
		const providerType = info.providerType;
		if (OAUTH_ONLY.has(providerType) && info.method !== "oauth") continue;

		const accountName = entry.name.trim() || info.providerName;
		const secretPayload = await readSecretPayload(serverHost, records, secrets, entry.provider, callCtx);

		if (providerType === "github-copilot") {
			let ghToken = "";
			if (info.method === "oauth") {
				ghToken = typeof secretPayload?.refresh === "string" ? secretPayload.refresh : "";
			} else {
				if (typeof secretPayload?.key === "string" && secretPayload.key) {
					ghToken = secretPayload.key;
				} else if (providerRef.authorize !== undefined) {
					const authRes = await providerRef.authorize({}, callCtx).catch(() => null);
					ghToken = authRes?.auth.apiKey ?? "";
				}
			}
			if (!ghToken) continue;
			const enterpriseUrl =
				typeof secretPayload?.enterpriseUrl === "string" ? secretPayload.enterpriseUrl : undefined;
			resolved.push({
				providerId: entry.provider,
				thingKind: entry.kind,
				accountName,
				provider: providerType,
				token: ghToken,
				enterpriseUrl,
			});
			continue;
		}

		let bearer: string | null = null;
		if (secretPayload?.type === "oauth" && typeof secretPayload.access === "string") {
			const freshEnough =
				typeof secretPayload.expires === "number" && secretPayload.expires > Date.now() + EXPIRY_BUFFER_MS;
			if (freshEnough) {
				bearer = secretPayload.access;
			}
		}
		if (bearer === null && providerRef.authorize !== undefined) {
			const authRes = await providerRef.authorize({}, callCtx).catch(() => null);
			bearer = authRes?.auth.apiKey ?? null;
		}
		if (bearer === null) {
			if (secretPayload?.type === "oauth" && typeof secretPayload.access === "string") {
				bearer = secretPayload.access;
			} else if (secretPayload?.type === "api_key" && typeof secretPayload.key === "string") {
				bearer = secretPayload.key;
			}
		}

		if (!bearer) continue;
		const accountId = typeof secretPayload?.accountId === "string" ? secretPayload.accountId : undefined;
		const gatewayUrl =
			typeof secretPayload?.gatewayUrl === "string"
				? secretPayload.gatewayUrl
				: typeof secretPayload?.gateway === "string"
					? secretPayload.gateway
					: undefined;
		resolved.push({
			providerId: entry.provider,
			thingKind: entry.kind,
			accountName,
			provider: providerType,
			token: bearer,
			accountId,
			gatewayUrl,
		});
	}
	return resolved;
}

export default defineFacet((host, self) => {
	self.contribute(Preferences, [RailPanelPreference]);

	host.serve(
		Allowances,
		(_params, _principal, _admitted, objSelf) => {
			const runtime = objSelf.registry(ServerRuntime);
			const records = objSelf.get(ThingRecords, {});
			const secrets = objSelf.get(Secrets, {});

			const service = createAllowanceService({
				redact: redactedAnswer,
				listAccounts: async () => [],
			});

			return {
				list: async ({ refresh, providerId }, callCtx) => ({
					accounts: await service(providerId, refresh === true, () =>
						resolveAccountsForCaller(callCtx, runtime.value.host, records, secrets),
					),
				}),
			};
		},
		{ admit: admitOwner },
	);
});
