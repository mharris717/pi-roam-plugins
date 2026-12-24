// A store that an earlier version of the plugin wrote opens with today's code, its links kept.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type EpochMs,
	type Facet,
	type FacetHost,
	type Host,
	method,
	obj,
	openStore,
	type PersonId,
	type PiRoamPrincipal,
	Server,
	type SessionId,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { TelegramBot } from "../contract.ts";
import { telegramPlugin } from "../plugin.ts";
import { LinksV1, LinksV2, serveStore, TelegramStore } from "../store.ts";

for (const [version, OldLinks, over] of [
	[1, LinksV1, []],
	[2, LinksV2, [9]],
] as const)
	it(`keeps the links version ${version} wrote`, async () => {
		const folder = await mkdtemp(join(tmpdir(), "telegram-store-"));
		const path = join(folder, "store.db");
		const key = { bot: ids.thing("b", TelegramBot), chat: 501, topic: 0 };
		const row = {
			...key,
			title: "Ann Lee",
			session: ids.workspace("s") as unknown as SessionId,
			by: ids.person("ann") as PersonId,
			conversation: "7" as ConversationKey,
			entry: 12,
			at: 1 as EpochMs,
		};
		const OldStore = telegramPlugin.local("store", { version: 1, params: {}, members: { fill: method(obj({})) } });
		const old = defineFacet((host: FacetHost<PiRoamPrincipal>) => {
			host.serve(OldStore, (_params, self) => {
				const links = self.table(OldLinks as typeof LinksV2);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							tx.put(links, { ...row, ...(over.length > 0 ? { over: over[0] } : {}) } as typeof row & {
								over: number;
							});
							return null;
						}, ctx),
				};
			});
		});
		try {
			await on(path, old, async (host) => {
				await (await host.get(OldStore, {}, context)).fill({}, context);
			});
			await on(path, defineFacet(serveStore), async (host) => {
				const store = await host.get(TelegramStore, {}, context);
				assert.deepEqual(await store.linkAt(key, context), { ...row, overs: [...over], problem: null });
				const { title: _title, by: _by, ...cursor } = row;
				for (const stopped of [12, 15]) await store.advance({ ...cursor, over: stopped }, context);
				assert.deepEqual((await store.linkAt(key, context))?.overs, [...over, 12, 15]);
			});
		} finally {
			await rm(folder, { recursive: true });
		}
	});

/** A host on the store file at `path` with `facet` loaded, for `work`; closed after it. */
async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: telegramPlugin.name, facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
