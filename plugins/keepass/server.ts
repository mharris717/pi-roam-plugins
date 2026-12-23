// Server facet for `rcarmo.keepass`: the vault kind over its store and the keepass-mcp client. The master password
// stays on this host: neither pages nor session workers can hold `Secrets`.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { checkPassword, checkUrl, code, entry, inspectKey, overview, search, secret } from "./client.ts";
import { VaultKind } from "./contract.ts";
import { serveStore, VaultStore, withVault } from "./store.ts";

export default defineFacet((host) => {
	serveStore(host);
	thingServer(host, VaultKind, {
		// Device policy may keep people from making vaults.
		policy: { restrict: {} },
		implement: ({ thing, self }) => {
			const store = self.get(VaultStore, {});
			const stored = store.vaults.at(thing);
			return {
				connection: () => self.derive([stored], ([{ url, token }]) => ({ url, connected: token !== "" })),
				search: (args, ctx) => withVault(thing, (access) => search(access, args, ctx.abortSignal), ctx),
				entry: ({ target }, ctx) => withVault(thing, (access) => entry(access, target, ctx.abortSignal), ctx),
				inspectKey: ({ target }, ctx) =>
					withVault(thing, (access) => inspectKey(access, target, ctx.abortSignal), ctx),
				code: ({ target }, ctx) => withVault(thing, (access) => code(access, target, ctx.abortSignal), ctx),
				secret: ({ target, field }, ctx) =>
					withVault(thing, (access) => secret(access, target, field, ctx.abortSignal), ctx),
				connect: async ({ url, password }, ctx) => {
					const address = checkUrl(url);
					checkPassword(password);
					const found = await overview({ url: address, password }, ctx.abortSignal);
					await store.save({ vault: thing, url: address, password }, ctx);
					return found;
				},
				check: (ctx) => withVault(thing, (access) => overview(access, ctx.abortSignal), ctx),
				disconnect: (ctx) => store.forget({ vault: thing }, ctx),
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(VaultStore, {})).clear({ vault: thing }, ctx);
		},
	});
});
