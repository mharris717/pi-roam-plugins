// Server facet for `rcarmo.allowances`: serves the owner-only `Allowances` remote contract,
// discovering configured `ModelProvider` Things purely through public `@earendil-works/pi-roam/v1` contracts.

import {
	BACKGROUND_CONTEXT,
	type Context,
	defineFacet,
	type Host,
	idOf,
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
}

const SECRETS_OWNER = "pi.secrets" as PluginName;
const OAUTH_ONLY = new Set<AllowanceProvider>(["github-copilot", "openai-codex", "anthropic", "xai"]);
const EXPIRY_BUFFER_MS = 30_000;

async function listLiveWorkspaces(host: Host<PiRoamPrincipal>, ctx: Context): Promise<readonly WorkspaceId[]> {
	return host.root(async (rootCtx) => {
		const places = await rootCtx.get(RolePlaces, {
			under: PI_WORKSPACE,
			kind: "",
			containers: true,
			makes: "",
			activity: false,
		});
		const listed = await until(places.list, () => true, rootCtx);
		const ids = new Set<WorkspaceId>([PI_WORKSPACE]);
		for (const row of listed.rows) ids.add(row.workspace);
		return [...ids];
	}, ctx);
}

async function discoverProviderThings(
	host: Host<PiRoamPrincipal>,
	ctx: Context,
): Promise<readonly { readonly workspace: WorkspaceId; readonly provider: ProviderId; readonly name: string }[]> {
	const workspaces = await listLiveWorkspaces(host, ctx);
	const seen = new Set<ProviderId>();
	const found: { readonly workspace: WorkspaceId; readonly provider: ProviderId; readonly name: string }[] = [];

	await host.root(async (rootCtx) => {
		for (const workspace of workspaces) {
			const things = await rootCtx.get(ThingsList, { workspace, kind: NO_KIND, from: "here" });
			const listed = await until(things.list, () => true, rootCtx);
			for (const row of listed.rows) {
				const provider = idOf(ModelProvider, row);
				if (provider === undefined || seen.has(provider)) continue;
				seen.add(provider);
				found.push({ workspace, provider, name: row.name });
			}
		}
	}, ctx);

	return found;
}

async function readSecretPayload(
	records: Awaited<ReturnType<Parameters<Host<PiRoamPrincipal>["root"]>[0]>> extends never ? never : unknown,
	secrets: Parameters<typeof withSecret>[0],
	thing: ThingId,
	ctx: Context,
): Promise<StoredSecretPayload | null> {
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
		const page = await recObj.records.ofThing.page({ owner: SECRETS_OWNER, thing }, 4, ctx);
		for (const item of page.items) {
			const decoded = await withSecret(
				secrets,
				{ thing, token: item.token },
				(bytes) => JSON.parse(new TextDecoder("utf-8").decode(bytes)) as StoredSecretPayload,
				ctx,
			).catch(() => null);
			if (decoded !== null && typeof decoded === "object") return decoded;
		}
		return null;
	} catch {
		return null;
	}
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
				listAccounts: async () => {
					const serverHost = runtime.value.host;
					const discovered = await discoverProviderThings(serverHost, BACKGROUND_CONTEXT).catch(() => []);
					if (discovered.length === 0) return [];

					return serverHost.root(async (rootCtx) => {
						const resolved: ResolvedAllowanceCredential[] = [];
						for (const entry of discovered) {
							const providerRef = await rootCtx
								.get(ModelProvider.contract, { workspace: entry.workspace, thing: entry.provider })
								.catch(() => null);
							if (providerRef === null) continue;

							const info = await until(providerRef.info, () => true, rootCtx).catch(() => null);
							if (info === null || !isAllowanceProvider(info.providerType)) continue;
							const providerType = info.providerType;
							if (OAUTH_ONLY.has(providerType) && info.method !== "oauth") continue;

							const accountName = entry.name.trim() || info.providerName;
							const secretPayload = await readSecretPayload(records, secrets, entry.provider, rootCtx);

							if (providerType === "github-copilot") {
								const ghToken = typeof secretPayload?.refresh === "string" ? secretPayload.refresh : "";
								if (!ghToken) continue;
								const enterpriseUrl =
									typeof secretPayload?.enterpriseUrl === "string" ? secretPayload.enterpriseUrl : undefined;
								resolved.push({
									providerId: entry.provider,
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
									typeof secretPayload.expires === "number" &&
									secretPayload.expires > Date.now() + EXPIRY_BUFFER_MS;
								if (freshEnough) {
									bearer = secretPayload.access;
								}
							}
							if (bearer === null && providerRef.authorize !== undefined) {
								const authRes = await providerRef.authorize({}, rootCtx).catch(() => null);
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
							const accountId =
								typeof secretPayload?.accountId === "string" ? secretPayload.accountId : undefined;
							resolved.push({
								providerId: entry.provider,
								accountName,
								provider: providerType,
								token: bearer,
								accountId,
							});
						}
						return resolved;
					}, BACKGROUND_CONTEXT);
				},
			});

			return {
				list: async ({ refresh, providerId }) => ({
					accounts: await service(providerId, refresh === true),
				}),
			};
		},
		{ admit: admitOwner },
	);
});
