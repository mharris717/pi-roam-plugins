// Per-account allowance caching, in-flight deduplication, Retry-After backoff, and secret redaction
// adapted from `rcarmo/piclaw` (`runtime/src/agent-pool/subscription-allowances/index.ts`).

import { createHash } from "node:crypto";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	boundedUsageFetcher,
	type Fetcher,
	fetchAnthropicSubscriptionUsage,
	fetchCodexSubscriptionUsage,
	fetchGitHubCopilotSubscriptionUsage,
	fetchOpenCodeGoSubscriptionUsage,
	fetchOpenRouterUsage,
	fetchRadiusUsage,
	fetchXaiSubscriptionUsage,
} from "./adapters.ts";
import type { AllowanceAccount, AllowanceProvider, SubscriptionUsage } from "./contract.ts";
import { SubscriptionUsageError } from "./window-math.ts";

export interface ResolvedAllowanceCredential {
	readonly providerId: ProviderId;
	readonly accountName: string;
	readonly provider: AllowanceProvider;
	readonly token: string;
	readonly accountId?: string | undefined;
	readonly enterpriseUrl?: string | undefined;
}

export interface AllowanceServiceOptions {
	readonly listAccounts: () => Promise<readonly ResolvedAllowanceCredential[]>;
	readonly fetcher?: Fetcher | undefined;
	readonly now?: (() => number) | undefined;
	readonly redact?: ((text: string, secret: string) => string) | undefined;
}

function defaultRedact(text: string, secret: string): string {
	return (secret === "" ? text : text.replaceAll(secret, "[redacted]"))
		.replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
		.replace(/token\s+\S+/gi, "token [redacted]");
}

function credentialDigest(cred: ResolvedAllowanceCredential): string {
	return createHash("sha256")
		.update(JSON.stringify([cred.provider, cred.token, cred.accountId ?? "", cred.enterpriseUrl ?? ""]))
		.digest("hex");
}

async function queryProvider(cred: ResolvedAllowanceCredential, fetchUsage: Fetcher): Promise<SubscriptionUsage> {
	switch (cred.provider) {
		case "anthropic":
			return fetchAnthropicSubscriptionUsage(cred.token, fetchUsage);
		case "openai-codex":
			return fetchCodexSubscriptionUsage(cred.token, fetchUsage, cred.accountId);
		case "github-copilot":
			return fetchGitHubCopilotSubscriptionUsage(cred.token, fetchUsage, cred.enterpriseUrl);
		case "opencode-go":
			return fetchOpenCodeGoSubscriptionUsage(cred.token, fetchUsage);
		case "radius":
			return fetchRadiusUsage(cred.token, fetchUsage);
		case "xai":
			return fetchXaiSubscriptionUsage(cred.token, fetchUsage);
		case "openrouter":
			return fetchOpenRouterUsage(cred.token, fetchUsage);
	}
}

export function createAllowanceService(options: AllowanceServiceOptions) {
	const fetchUsage = boundedUsageFetcher(options.fetcher ?? fetch);
	const now = options.now ?? Date.now;
	const redact = options.redact ?? defaultRedact;

	const cache = new Map<
		ProviderId,
		{
			readonly key: string;
			readonly next: number;
			readonly manual: number;
			readonly account: AllowanceAccount;
		}
	>();
	const pending = new Map<ProviderId, Promise<AllowanceAccount | null>>();

	async function refreshOne(
		cred: ResolvedAllowanceCredential,
		manual: boolean,
		recheckKey: () => Promise<string | null>,
	): Promise<AllowanceAccount | null> {
		const key = credentialDigest(cred);
		let cached = cache.get(cred.providerId);
		if (cached?.key !== key) {
			cache.delete(cred.providerId);
			cached = undefined;
		}
		if (cached && now() < (manual ? cached.manual : cached.next)) {
			return cached.account.accountName === cred.accountName
				? cached.account
				: { ...cached.account, accountName: cred.accountName };
		}

		let account: AllowanceAccount;
		let retryMs = 0;
		try {
			const usage = await queryProvider(cred, fetchUsage);
			account = {
				providerId: cred.providerId,
				accountName: cred.accountName,
				provider: cred.provider,
				usage,
				stale: false,
				error: null,
			};
		} catch (err) {
			if (err instanceof SubscriptionUsageError) {
				retryMs = (err.retryAfterSeconds ?? 0) * 1000;
			}
			const rawMessage = err instanceof SubscriptionUsageError ? err.message : "Unable to check allowances.";
			account = {
				providerId: cred.providerId,
				accountName: cred.accountName,
				provider: cred.provider,
				usage: cached?.account.usage ?? null,
				stale: cached?.account.usage != null,
				error: redact(rawMessage, cred.token),
			};
		}

		if ((await recheckKey()) !== key) return null;

		const cooldown = Math.max(cred.provider === "anthropic" ? 60_000 : 15_000, retryMs);
		const at = now();
		const upcoming =
			account.usage?.windows.flatMap((w) => {
				const reset = Date.parse(w.resetsAt ?? "");
				return reset > at ? [reset - at] : [];
			}) ?? [];
		const autoTtl = upcoming.length > 0 ? Math.min(300_000, ...upcoming) : 300_000;
		cache.set(cred.providerId, {
			key,
			next: at + Math.max(autoTtl, cooldown),
			manual: at + cooldown,
			account,
		});
		return account;
	}

	function readOne(
		cred: ResolvedAllowanceCredential,
		manual: boolean,
		recheckKey: () => Promise<string | null>,
	): Promise<AllowanceAccount | null> {
		const inFlight = pending.get(cred.providerId);
		if (inFlight !== undefined) return inFlight;
		const req = refreshOne(cred, manual, recheckKey)
			.catch(() => null)
			.finally(() => pending.delete(cred.providerId));
		pending.set(cred.providerId, req);
		return req;
	}

	return async (filterProviderId?: ProviderId | undefined, manual = false): Promise<AllowanceAccount[]> => {
		const discovered = await options.listAccounts();
		const byId = new Map(discovered.map((c) => [c.providerId, c]));
		for (const id of cache.keys()) {
			if (!byId.has(id)) cache.delete(id);
		}
		const targets =
			filterProviderId !== undefined ? discovered.filter((c) => c.providerId === filterProviderId) : discovered;

		const settled = await Promise.all(
			targets.map((cred) =>
				readOne(cred, manual, async () => {
					const latest = (await options.listAccounts()).find((c) => c.providerId === cred.providerId);
					return latest ? credentialDigest(latest) : null;
				}),
			),
		);
		return settled.filter((item): item is AllowanceAccount => item !== null);
	};
}
