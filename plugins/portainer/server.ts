// Server facet for `rcarmo.portainer`: keeps each endpoint's address, health and API key (as a `pi.secrets` token), and
// runs its workflows. The key is read from the vault for one call at a time and never leaves this facet.

import {
	bool,
	type Ctx,
	checkValue,
	defineFacet,
	type JsonValue,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { HttpFailure, PortainerClient } from "./client.ts";
import {
	type EndpointId,
	EndpointKind,
	type Health,
	HealthSchema,
	normaliseUrl,
	portainerError,
	type RequestCall,
	UNKNOWN_HEALTH,
} from "./contract.ts";
import { PortainerEngine } from "./engine.ts";
import { portainerPlugin } from "./plugin.ts";
import { RollbackFailure } from "./upgrade.ts";
import { WORKFLOWS, type WorkflowName, type WorkflowTick } from "./workflows.ts";

const Stored = obj({
	url: str(),
	allowInsecureTls: bool(),
	/** The API key's `pi.secrets` token; empty while there is none. */
	token: str(),
	health: HealthSchema,
});

const Settings = portainerPlugin.thingValue(EndpointKind, "settings", {
	version: 1,
	schema: Stored,
	empty: { url: "", allowInsecureTls: false, token: "", health: UNKNOWN_HEALTH },
});

const MAX_REQUEST_BYTES = 1024 * 1024;

type Call = Ctx<PiRoamPrincipal>;

/** Runs `act`, turning what went wrong into a refusal whose words reach the caller. */
async function said<T>(act: () => Promise<T>): Promise<T> {
	try {
		return await act();
	} catch (error) {
		if (error instanceof HttpFailure || error instanceof RollbackFailure) throw portainerError(error.message);
		throw error;
	}
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : "Portainer couldn't be reached.";
}

export default defineFacet((host) => {
	/** The changes under way, by endpoint and what they change: one at a time each. */
	const busy = new Set<string>();
	/** Each endpoint's configuration changes, one after another. */
	const configuring = new Map<EndpointId, Promise<unknown>>();

	async function exclusive<T>(key: string, act: () => Promise<T>): Promise<T> {
		if (busy.has(key)) throw portainerError("Another change of this is still under way. Try again once it ends.");
		busy.add(key);
		try {
			return await act();
		} finally {
			busy.delete(key);
		}
	}

	async function inTurn<T>(thing: EndpointId, act: () => Promise<T>): Promise<T> {
		const before = configuring.get(thing) ?? Promise.resolve();
		const turn = before.then(act, act);
		const settled = turn.catch(() => {});
		configuring.set(thing, settled);
		try {
			return await turn;
		} finally {
			if (configuring.get(thing) === settled) configuring.delete(thing);
		}
	}

	thingServer(host, EndpointKind, {
		policy: { restrict: {} },
		values: [Settings],
		implement: ({ thing, self }) => {
			const settings = Settings.at(self, thing);
			const secrets = self.get(Secrets, {});

			/** Runs `use` with a client of the endpoint as it is configured now. */
			const withClient = async <T>(use: (client: PortainerClient) => Promise<T>, ctx: Call): Promise<T> => {
				const { url, allowInsecureTls, token } = settings.value.value;
				if (token === "")
					throw portainerError("This endpoint has no API key yet. A person adds one in its settings.");
				let key: string;
				try {
					key = await withSecret(secrets, { thing, token }, (bytes) => new TextDecoder().decode(bytes), ctx);
				} catch (error) {
					if (!valueUnavailable(error)) throw error;
					throw portainerError(
						"This endpoint's API key can't be read on this Pi any more. Add it again in its settings.",
					);
				}
				return said(() => use(new PortainerClient({ url, allowInsecureTls, key })));
			};

			const checkNow = async (ctx: Call): Promise<Health> => {
				const { url, token } = settings.value.value;
				let health: Health;
				try {
					health = await withClient(async (client) => {
						const options = { timeoutMs: 15_000, signal: ctx.abortSignal };
						const status = await client.json("/api/system/status", options);
						const environments = await client.json("/api/endpoints", options);
						if (!Array.isArray(environments)) {
							throw portainerError("That address answers, but not as Portainer's API does.");
						}
						return {
							status: "ok",
							version: typeof status?.Version === "string" ? status.Version : null,
							environments: environments.length,
							message: null,
							checkedAt: new Date().toISOString(),
						};
					}, ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) throw error;
					health = {
						status: "error",
						version: null,
						environments: null,
						message: messageOf(error),
						checkedAt: new Date().toISOString(),
					};
				}
				// An answer about settings changed meanwhile says nothing about the new ones.
				await settings.update((now) => (now.url === url && now.token === token ? { ...now, health } : now), ctx);
				return health;
			};

			const runWorkflow = async (
				tick: WorkflowTick,
				{ workflow, params }: { readonly workflow: WorkflowName; readonly params: object },
				ctx: Call,
			) => {
				const spec = WORKFLOWS[workflow];
				if (spec.tick !== tick) throw portainerError(`${workflow} is a workflow of the "${spec.tick}" permission.`);
				const issue = checkValue(spec.params, params);
				if (issue !== undefined) throw portainerError(`${workflow}: ${issue}`);
				const result = await withClient(
					(client) =>
						new PortainerEngine(client, {
							exclusive: (key, act) => exclusive(`${thing}:${key}`, act),
							signal: ctx.abortSignal,
						}).run(workflow, params),
					ctx,
				);
				return { result: result as JsonValue };
			};

			const send = async ({ method, path, query, body }: RequestCall, ctx: Call) =>
				withClient(async (client) => {
					const answer = await client.raw(path, {
						method,
						...(query === undefined ? {} : { query }),
						...(body === undefined ? {} : { body }),
						maxBytes: MAX_REQUEST_BYTES,
						timeoutMs: 120_000,
						signal: ctx.abortSignal,
					});
					const text = client.redact(answer.body.toString("utf8"));
					let parsed: JsonValue = text;
					try {
						parsed = text === "" ? null : (JSON.parse(text) as JsonValue);
					} catch {
						// Not JSON (a stream, a plain "OK"): its text.
					}
					return { status: answer.status, body: parsed };
				}, ctx);

			return {
				url: () => self.derive([settings.value], ([value]) => value.url),
				allowInsecureTls: () => self.derive([settings.value], ([value]) => value.allowInsecureTls),
				hasKey: () => self.derive([settings.value], ([value]) => value.token !== ""),
				health: () => self.derive([settings.value], ([value]) => value.health),
				check: (_args, ctx) => checkNow(ctx),
				look: (call, ctx) => runWorkflow("read", call, ctx),
				examine: (call, ctx) => runWorkflow("inspect", call, ctx),
				run: (call, ctx) => runWorkflow("operate", call, ctx),
				send,
				configure: async ({ url: address, allowInsecureTls, key: typed }, ctx) => {
					const url = normaliseUrl(address);
					const key = typed?.trim();
					if (key !== undefined && !/^[\x21-\x7e]+$/.test(key)) {
						throw portainerError("That isn't a Portainer API key. Copy it from My account → Access tokens.");
					}
					await inTurn(thing, async () => {
						const before = settings.value.value;
						const moved = url !== before.url || (allowInsecureTls && !before.allowInsecureTls);
						let token = moved ? "" : before.token;
						if (key !== undefined) {
							token = await secrets.put({ thing, value: new TextEncoder().encode(key) }, ctx);
						}
						try {
							await settings.update(() => ({ url, allowInsecureTls, token, health: UNKNOWN_HEALTH }), ctx);
						} catch (error) {
							if (key !== undefined) await secrets.remove({ thing, token }, ctx).catch(() => {});
							throw error;
						}
						if (before.token !== "" && before.token !== token) {
							await secrets.remove({ thing, token: before.token }, ctx);
						}
					});
					return settings.value.value.token === "" ? UNKNOWN_HEALTH : checkNow(ctx);
				},
				clearKey: async (ctx) =>
					inTurn(thing, async () => {
						const { token } = settings.value.value;
						if (token === "") return null;
						await settings.update((now) => ({ ...now, token: "", health: UNKNOWN_HEALTH }), ctx);
						await secrets.remove({ thing, token }, ctx);
						return null;
					}),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Settings.start(
				thing,
				{
					url: normaliseUrl(input.url),
					allowInsecureTls: input.allowInsecureTls ?? false,
					token: "",
					health: UNKNOWN_HEALTH,
				},
				ctx,
			);
		},
	});
});
