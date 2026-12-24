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
import { LinksV1, serveStore, TelegramStore } from "../store.ts";

it("keeps the links version 1 wrote", async () => {
	const folder = await mkdtemp(join(tmpdir(), "telegram-store-"));
	const path = join(folder, "store.db");
	const key = { bot: ids.thing("b", TelegramBot), chat: 501, topic: 0 };
	const row = {
		...key,
		title: "Ann Lee",
		session: ids.workspace("s") as unknown as SessionId,
		by: ids.person("ann") as PersonId,
		conversation: "main" as ConversationKey,
		entry: 12,
		at: 1 as EpochMs,
	};
	const OldStore = telegramPlugin.local("store", { version: 1, params: {}, members: { fill: method(obj({})) } });
	const old = defineFacet((host: FacetHost<PiRoamPrincipal>) => {
		host.serve(OldStore, (_params, self) => {
			const links = self.table(LinksV1);
			return {
				fill: (_args, ctx) =>
					self.tx(async (tx) => {
						tx.put(links, row);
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
			assert.deepEqual(await store.linkAt(key, context), { ...row, over: 0, problem: null });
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
