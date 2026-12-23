// The vaults' store (`rcarmo.keepass.store`): each vault's source and the token of its master password in Pi's
// Secrets, never the password. It checks no caller: the vault kind's ticks do.

import {
	type Ctx,
	type FacetHost,
	keyed,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import type { VaultAccess } from "./client.ts";
import { messages, VaultId, VaultSource } from "./contract.ts";
import { keepassPlugin } from "./plugin.ts";
import { refusal } from "./problems.ts";
import { runsOf } from "./source.ts";

/** `source` is `null` until its make wrote it; `token` is `""` while the vault is not connected. */
const Stored = obj({ source: union([VaultSource, nul()]), token: str() });

const Vaults = keepassPlugin.document("vaults", {
	schema: Stored,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ source: null, token: "" }),
	checkpointWhen: () => true,
});

export const VaultStore = keepassPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		vaults: keyed(Stored),
		/** Writes a new vault's source, which never changes after. */
		start: method(obj({ vault: VaultId, source: VaultSource })),
		/** Settles what device policy knows `vault` to run, left open by an older version or a crash. */
		recover: method(obj({ vault: VaultId })),
		/** Saves `vault`'s password, replacing the one before. */
		save: method(obj({ vault: VaultId, password: str() })),
		/** Forgets the password. Safe to repeat. */
		forget: method(obj({ vault: VaultId })),
		/** Removes a deleted vault's row; its secrets go with the thing. Safe to repeat. */
		clear: method(obj({ vault: VaultId })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(VaultStore, (_params, self) => {
		const vaults = self.document(Vaults);
		const secrets = self.get(Secrets, {});
		const things = self.get(Things, {});
		// One write at a time: `keepOnly` of one save must not drop the secret another is about to name.
		let last: Promise<unknown> = Promise.resolve();
		const inTurn = <T>(write: () => Promise<T>): Promise<T> => {
			const turn = last.then(write);
			last = turn.catch(() => {});
			return turn;
		};
		const setToken = (vault: VaultId, token: string, ctx: Ctx<PiRoamPrincipal>) =>
			vaults.change(
				vault,
				(draft) => {
					draft.token = token;
				},
				ctx,
			);
		return {
			vaults,
			start: async ({ vault, source }, ctx) => {
				await vaults.change(
					vault,
					(draft) => {
						draft.source = source;
					},
					ctx,
				);
				return null;
			},
			recover: async ({ vault }, ctx) => {
				if ((await things.judgedRow({ thing: vault }, ctx)) === null) return null;
				const { token } = await things.markRuns({ thing: vault }, ctx);
				const source = (await vaults.get(vault, ctx))?.source ?? null;
				const current =
					source === null
						? ({ kind: "unknown", why: "no source" } as const)
						: ({ kind: "known", runs: runsOf(source) } as const);
				await things.settleRuns({ thing: vault, token, current }, ctx);
				return null;
			},
			save: ({ vault, password }, ctx) =>
				inTurn(async () => {
					const value = new TextEncoder().encode(password);
					let token: string;
					try {
						token = await secrets.put({ thing: vault, value }, ctx);
					} finally {
						value.fill(0);
					}
					await setToken(vault, token, ctx);
					await secrets.keepOnly({ thing: vault, tokens: [token] }, ctx);
					return null;
				}),
			forget: ({ vault }, ctx) =>
				inTurn(async () => {
					await setToken(vault, "", ctx);
					await secrets.keepOnly({ thing: vault }, ctx);
					return null;
				}),
			clear: ({ vault }, ctx) =>
				inTurn(async () => {
					await vaults.retire(vault, ctx);
					return null;
				}),
		};
	});
}

/** Runs `use` with `vault`'s source and password, read for this call; a refusal in words when there is none. */
export async function withVault<T>(
	vault: VaultId,
	use: (access: VaultAccess) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	const stored = await (await ctx.get(VaultStore, {})).vaults.get(vault, ctx);
	if (stored === undefined || stored.source === null || stored.token === "") {
		throw refusal("not-connected", "this vault is not connected", messages.message("notConnected"));
	}
	const secrets = await ctx.get(Secrets, {});
	const password = await withSecret(
		secrets,
		{ thing: vault, token: stored.token },
		(bytes) => new TextDecoder().decode(bytes),
		ctx,
	).catch((error: unknown) => {
		if (!valueUnavailable(error)) throw error;
		throw refusal("password-gone", "the saved master password can't be read", messages.message("passwordGone"));
	});
	return use({ source: stored.source, password });
}
