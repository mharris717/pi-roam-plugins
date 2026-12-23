// The vaults' store (`rcarmo.keepass.store`): each vault's address and the token of its master password in Pi's
// Secrets, never the password. It checks no caller: the vault kind's ticks do.

import {
	type Ctx,
	type FacetHost,
	keyed,
	method,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { refusal, type VaultAccess } from "./client.ts";
import { messages, VaultId } from "./contract.ts";
import { keepassPlugin } from "./plugin.ts";

/** `token` is `""` while the vault is not connected. */
const Stored = obj({ url: str(), token: str() });
type Stored = Static<typeof Stored>;

const Vaults = keepassPlugin.document("vaults", {
	schema: Stored,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ url: "", token: "" }),
	checkpointWhen: () => true,
});

export const VaultStore = keepassPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		vaults: keyed(Stored),
		/** Saves where `vault` is served and its password, replacing the ones before. */
		save: method(obj({ vault: VaultId, url: str(), password: str() })),
		/** Forgets both. Safe to repeat. */
		forget: method(obj({ vault: VaultId })),
		/** Removes a deleted vault's row; its secrets go with the thing. Safe to repeat. */
		clear: method(obj({ vault: VaultId })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(VaultStore, (_params, self) => {
		const vaults = self.document(Vaults);
		const secrets = self.get(Secrets, {});
		// One write at a time: `keepOnly` of one save must not drop the secret another is about to name.
		let last: Promise<unknown> = Promise.resolve();
		const inTurn = <T>(write: () => Promise<T>): Promise<T> => {
			const turn = last.then(write);
			last = turn.catch(() => {});
			return turn;
		};
		const set = (vault: VaultId, next: Stored, ctx: Ctx<PiRoamPrincipal>) =>
			vaults.change(
				vault,
				(draft) => {
					draft.url = next.url;
					draft.token = next.token;
				},
				ctx,
			);
		return {
			vaults,
			save: ({ vault, url, password }, ctx) =>
				inTurn(async () => {
					const value = new TextEncoder().encode(password);
					let token: string;
					try {
						token = await secrets.put({ thing: vault, value }, ctx);
					} finally {
						value.fill(0);
					}
					await set(vault, { url, token }, ctx);
					await secrets.keepOnly({ thing: vault, tokens: [token] }, ctx);
					return null;
				}),
			forget: ({ vault }, ctx) =>
				inTurn(async () => {
					await set(vault, { url: "", token: "" }, ctx);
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

/** Runs `use` with `vault`'s address and password, read for this call; a refusal in words when there is none. */
export async function withVault<T>(
	vault: VaultId,
	use: (access: VaultAccess) => Promise<T>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	const stored = await (await ctx.get(VaultStore, {})).vaults.get(vault, ctx);
	if (stored === undefined || stored.token === "") {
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
	return use({ url: stored.url, password });
}
