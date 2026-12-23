import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { collectedByKey, BACKGROUND_CONTEXT as context, defineFacet } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { testPlugin } from "@earendil-works/pi-roam/v1/testing";
import {
	fetchAnthropicSubscriptionUsage,
	fetchCodexSubscriptionUsage,
	fetchDeepSeekUsage,
	fetchGitHubCopilotSubscriptionUsage,
	fetchMoonshotUsage,
	fetchOpenCodeGoSubscriptionUsage,
	fetchOpenRouterUsage,
	fetchRadiusUsage,
	fetchXaiSubscriptionUsage,
} from "../adapters.ts";
import { estimatedTimeToHitLimitSeconds, RailPanelPreference, usageWindowTiming } from "../contract.ts";
import { createSubscriptionService } from "../service.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const preferencesStub = defineFacet((host) => {
	host.serve(Preferences, {
		compose: (entries, { report }) => collectedByKey(entries, ({ name }) => name, report),
	});
});

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json", ...headers },
	});
}

it("normalises payloads across all eleven Pi Roam subscription and credit usage adapters", async () => {
	const anthropic = await fetchAnthropicSubscriptionUsage("tok-ant", async () =>
		jsonResponse({
			five_hour: { utilization: 42, resets_at: "2026-12-23T20:00:00Z" },
			seven_day_opus: { utilization: 18, resets_at: "2026-12-28T00:00:00Z" },
			extra_usage: { is_enabled: true },
		}),
	);
	assert.equal(anthropic.windows.length, 2);
	assert.equal(anthropic.windows[0]?.limitName, "Claude");
	assert.equal(anthropic.windows[0]?.kind, "primary");
	assert.equal(anthropic.details?.[0]?.value, "On");

	const fakeJwt = `eyJhbGciOiJub25lIn0.${Buffer.from(
		JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct_123" } }),
	).toString("base64url")}.sig`;
	const codex = await fetchCodexSubscriptionUsage(fakeJwt, async (_url, init) => {
		const h = new Headers(init.headers);
		assert.equal(h.get("ChatGPT-Account-Id"), "acct_123");
		return jsonResponse({
			plan_type: "pro",
			rate_limit: {
				allowed: true,
				limit_reached: false,
				primary_window: { used_percent: 31, limit_window_seconds: 18_000, reset_at: 1_798_060_000 },
			},
			credits: { unlimited: false, balance: "120.5" },
		});
	});
	assert.equal(codex.plan, "pro");
	assert.equal(codex.windows[0]?.usedPercent, 31);
	assert.equal(codex.credits?.balance, "120.5");

	const copilot = await fetchGitHubCopilotSubscriptionUsage("gho_123", async () =>
		jsonResponse({
			login: "octocat",
			chat_enabled: true,
			organization_login_list: ["acme"],
			copilot_plan: "enterprise",
			token_based_billing: true,
			quota_reset_date_utc: "2027-01-01T00:00:00Z",
			quota_snapshots: {
				premium_interactions: {
					entitlement: 1_000_000,
					remaining: 285_825.7,
					percent_remaining: 28.5,
					credits_used: 713_133,
					overage_permitted: true,
					snapshot_id: "snap_extra_field",
				},
			},
		}),
	);
	assert.equal(copilot.plan, "enterprise");
	assert.equal(copilot.windows[0]?.usedPercent, 71.5);

	const opencode = await fetchOpenCodeGoSubscriptionUsage("oc_123", async () =>
		jsonResponse({
			usage: {
				rolling: { status: "ok", percent: 25, resetsAt: "2026-12-23T21:00:00Z" },
				weekly: { status: "ok", percent: 12, resetsAt: "2026-12-28T00:00:00Z" },
				monthly: { status: "ok", percent: 8, resetsAt: "2027-01-01T00:00:00Z" },
			},
		}),
	);
	assert.equal(opencode.windows.length, 3);

	const radius = await fetchRadiusUsage("rad_123", async () =>
		jsonResponse({
			currency: "USD",
			balance: { available: 42.5 },
			current_period: { ends_at: "2027-01-01T00:00:00Z", actual_charged: 7.5 },
		}),
	);
	assert.equal(radius.balance?.available, 42.5);
	assert.equal(radius.balance?.monthSpend, 7.5);

	const xai = await fetchXaiSubscriptionUsage("xai_123", async () =>
		jsonResponse({
			subscriptionTier: "SuperGrok",
			config: {
				currentPeriod: { start: "2026-12-01T00:00:00Z", end: "2027-01-01T00:00:00Z" },
				creditUsagePercent: 55,
				prepaidBalance: { val: 1500 },
			},
		}),
	);
	assert.equal(xai.plan, "SuperGrok");
	assert.equal(xai.windows[0]?.usedPercent, 55);
	assert.equal(xai.balance?.available, 15);

	const openrouter = await fetchOpenRouterUsage("or_123", async () =>
		jsonResponse({
			data: {
				usage: 15,
				limit: 50,
				limit_remaining: 35,
				usage_monthly: 10,
			},
		}),
	);
	assert.equal(openrouter.windows[0]?.usedPercent, 30);
	assert.equal(openrouter.balance?.available, 35);

	const deepseek = await fetchDeepSeekUsage("ds_123", async () =>
		jsonResponse({
			is_available: true,
			balance_infos: [
				{ currency: "USD", total_balance: "18.75", topped_up_balance: "20.00", granted_balance: "0.00" },
			],
		}),
	);
	assert.equal(deepseek.balance?.currency, "USD");
	assert.equal(deepseek.balance?.available, 18.75);

	const moonshot = await fetchMoonshotUsage("ms_123", async () =>
		jsonResponse({
			data: { available_balance: 32.4, cash_balance: 30.0, voucher_balance: 2.4 },
		}),
	);
	assert.equal(moonshot.balance?.currency, "USD");
	assert.equal(moonshot.balance?.available, 32.4);

	const moonshotCn = await fetchMoonshotUsage(
		"ms_cn_123",
		async (url) => {
			assert.equal(url, "https://api.moonshot.cn/v1/users/me/balance");
			return jsonResponse({ data: { available_balance: 88.0 } });
		},
		"cn",
	);
	assert.equal(moonshotCn.balance?.currency, "CNY");
	assert.equal(moonshotCn.balance?.available, 88);
});

it("computes linear pacing, caches with Retry-After cooldowns, and scrubs secrets from errors", async () => {
	const timing = usageWindowTiming(
		{
			limitName: "Claude",
			meteredFeature: null,
			kind: "primary",
			usedPercent: 60,
			durationSeconds: 3600,
			resetsAt: "2026-12-23T18:00:00Z",
		},
		new Date("2026-12-23T17:30:00Z"),
	);
	assert.equal(timing.state, "active");
	if (timing.state === "active") {
		assert.equal(Math.round(timing.elapsedPercent), 50);
		assert.equal(Math.round(timing.paceDifferencePoints ?? 0), 10);
	}
	const est = estimatedTimeToHitLimitSeconds({
		reported: {
			limitName: "Claude",
			meteredFeature: null,
			kind: "primary",
			usedPercent: 60,
			durationSeconds: 3600,
			resetsAt: "2026-12-23T18:00:00Z",
		},
		timing,
	});
	assert.equal(Math.round(est), 1200);

	let clock = 1_000_000;
	let calls = 0;
	let shouldFail = false;
	const p1 = "prov-ant-1" as ProviderId;

	const poll = createSubscriptionService({
		now: () => clock,
		listAccounts: async () => [
			{
				providerId: p1,
				accountName: "Anthropic Work",
				provider: "anthropic",
				token: "secret-ant-token",
			},
		],
		fetcher: async () => {
			calls++;
			if (shouldFail) {
				return jsonResponse({ error: "rate limited Bearer secret-ant-token" }, 429, { "Retry-After": "120" });
			}
			return jsonResponse({
				five_hour: { utilization: 25, resets_at: "2026-12-23T20:00:00Z" },
			});
		},
	});

	const first = await poll();
	assert.equal(calls, 1);
	assert.equal(first[0]?.accountName, "Anthropic Work");
	assert.equal(first[0]?.stale, false);

	// Within 60s Anthropic cooldown, even manual=true returns cached result without hitting upstream
	clock += 30_000;
	await poll(undefined, true);
	assert.equal(calls, 1);

	// Past 60s cooldown, manual=true refreshes; on 429, preserves cached usage as stale and honours Retry-After
	clock += 35_000;
	shouldFail = true;
	const staleRes = await poll(undefined, true);
	assert.equal(calls, 2);
	assert.equal(staleRes[0]?.stale, true);
	assert.equal(staleRes[0]?.usage?.windows[0]?.usedPercent, 25);
	assert.ok(!staleRes[0]?.error?.includes("secret-ant-token"));
});

it("builds and loads the server facet cleanly via testPlugin", async () => {
	const isolated = await mkdtemp(join(tmpdir(), "subscriptions-isolated-"));
	await cp(ROOT, join(isolated, "subscriptions"), { recursive: true });
	const tested = await testPlugin(
		join(isolated, "subscriptions"),
		{ kind: "server", stubs: [{ name: "pi.preferences", facet: preferencesStub }] },
		context,
	);
	try {
		const declared = (await tested.host.registry(Preferences, context)).value;
		assert.equal(declared.get(RailPanelPreference.name)?.value.default, true);
	} finally {
		await tested.close(context);
		await rm(isolated, { recursive: true, force: true });
	}
});
