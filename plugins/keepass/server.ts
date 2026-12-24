// Server facet for `rcarmo.keepass`: the vault kind over its store and the keepass-mcp client. The master password
// stays on this host: neither pages nor session workers can hold `Secrets`. A vault's source is its make's and never
// changes, so a saved password only ever goes where the person who entered it saw, and device policy judges it once.

import { type Ctx, callerKeyOf, defineFacet, type PiRoamPrincipal, type RequestId } from "@earendil-works/pi-roam/v1";
import { callerOf, RequestOutcomeOf, serveRequestTypes, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import * as keepass from "./client.ts";
import { messages, RotateApproval, type VaultId, VaultKind, VaultSource } from "./contract.ts";
import { refusal } from "./problems.ts";
import { checkedSource, runsOf } from "./source.ts";
import { serveStore, VaultStore, withVault } from "./store.ts";

export default defineFacet((host, self) => {
	serveStore(host);
	serveRequestTypes(self, [RotateApproval]);
	const inTurn = writesInTurn();
	thingServer(host, VaultKind, {
		policy: {
			restrict: {
				runs: {
					prepared: VaultSource,
					prepare: ({ source }, { workspace, by }, ctx) => checkedSource(source, workspace, callerOf(by), ctx),
					runsOf,
					recover: async (thing, ctx) => {
						await (await ctx.get(VaultStore, {})).recover({ vault: thing }, ctx);
					},
				},
			},
		},
		implement: ({ thing, workspace, caller, self }) => {
			// Agents have `code` and `inspectKey`: a seed or a private key would outlive the task in their conversation.
			const all = caller.kind === "person";
			const store = self.get(VaultStore, {});
			const stored = store.vaults.at(thing);
			/** Runs `use` on the vault with its saved password. */
			const read = <T>(
				use: (access: keepass.VaultAccess, signal?: AbortSignal) => Promise<T>,
				ctx: Ctx<PiRoamPrincipal>,
			) => withVault(thing, (access) => use(access, ctx.abortSignal), ctx);
			const write: typeof read = (use, ctx) => inTurn(thing, () => read(use, ctx));
			const source = () => {
				const { source } = stored.value;
				if (source === null) throw refusal("not-connected", "no source", messages.message("notConnected"));
				return source;
			};
			return {
				connection: () => self.derive([stored], ([{ source, token }]) => ({ source, connected: token !== "" })),
				overview: (ctx) => read((access, signal) => keepass.overview(access, signal), ctx),
				health: (ctx) => keepass.health(source(), ctx.abortSignal),
				search: (args, ctx) => read((access, signal) => keepass.search(access, args, signal), ctx),
				entry: ({ target }, ctx) => read((access, signal) => keepass.entry(access, target, { all }, signal), ctx),
				inspectKey: ({ target }, ctx) => read((access, signal) => keepass.inspectKey(access, target, signal), ctx),
				help: ({ goal }, ctx) => read((access, signal) => keepass.help(access, goal, signal), ctx),
				guide: ({ topic }, ctx) => read((access, signal) => keepass.guide(access, topic, signal), ctx),
				code: ({ target }, ctx) => read((access, signal) => keepass.code(access, target, signal), ctx),
				secret: ({ target, field }, ctx) =>
					read((access, signal) => keepass.secret(access, target, field, { all }, signal), ctx),
				audit: (ctx) => read((access, signal) => keepass.audit(access, signal), ctx),
				create: (args, ctx) => write((access, signal) => keepass.create(access, args, signal), ctx),
				createKey: (args, ctx) => write((access, signal) => keepass.createKey(access, args, signal), ctx),
				rotate: (args, ctx) => write((access, signal) => keepass.rotate(access, args, signal), ctx),
				approved: async ({ request }, ctx) => {
					const { value } = (await ctx.get(RequestOutcomeOf, { request: request as RequestId })).outcome;
					if (value.kind !== "resolved") return false;
					const things = await ctx.get(Things, {});
					for (const { person, answer } of value.answers) {
						if (!isYes(answer)) continue;
						const callerKey = callerKeyOf({ kind: "person", person });
						const theirs = await things.answerOf({ workspace, thing, callerKey }, ctx);
						if (theirs?.ticks.includes("write") === true) return true;
					}
					return false;
				},
				connect: async ({ password }, ctx) => {
					keepass.checkPassword(password);
					const found = await keepass.overview({ source: source(), password }, ctx.abortSignal);
					await store.save({ vault: thing, password }, ctx);
					return found;
				},
				disconnect: (ctx) => store.forget({ vault: thing }, ctx),
			};
		},
		making: async ({ thing, prepared }, ctx) => {
			// The kind says what its things run, so every make of it is prepared.
			await (await ctx.get(VaultStore, {})).start({ vault: thing, source: prepared! }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(VaultStore, {})).clear({ vault: thing }, ctx);
		},
	});
});

const isYes = (answer: unknown) =>
	typeof answer === "object" && answer !== null && "allow" in answer && answer.allow === true;

/** Runs each vault's writes one after another: a local keepass-mcp per call would save over another's change. */
function writesInTurn() {
	const last = new Map<VaultId, Promise<unknown>>();
	return <T>(vault: VaultId, write: () => Promise<T>): Promise<T> => {
		const turn = (last.get(vault) ?? Promise.resolve()).then(write);
		const settled = turn
			.catch(() => {})
			.then(() => {
				if (last.get(vault) === settled) last.delete(vault);
			});
		last.set(vault, settled);
		return turn;
	};
}
