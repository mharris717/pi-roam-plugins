// The Telegram plugin on the server: the bot kind over its store (`implement`: what one caller may see and change), and
// the bridge itself, which runs with the server: a poll per bot that is on (`inbound.ts`) and a follower per linked
// chat (`outbound.ts`), started and stopped as the store changes.

import {
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	type JsonValue,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	sleep,
	untilAborted,
	Workspace,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { effectsOpen, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { BotApi, isToken, TelegramError } from "./bot-api.ts";
import { type BotStatus, TelegramBot, type TelegramBotId } from "./contract.ts";
import { listen } from "./inbound.ts";
import { messages } from "./messages.ts";
import { follow } from "./outbound.ts";
import type { Bridge } from "./own.ts";
import { telegramPlugin } from "./plugin.ts";
import { accessOf, cursorOf } from "./session.ts";
import { type BotRow, serveStore, TelegramStore } from "./store.ts";

/** How many rows the bridge follows: more bots and links than a Pi has. */
const EVERY = 10_000;

/** The waits after a token that couldn't be read: the first, doubling, and the longest. */
const TOKEN_MS = 5_000;
const TOKEN_MAX_MS = 5 * 60_000;

export default defineFacet((host) => {
	serveStore(host);

	thingServer(host, TelegramBot, {
		implement: ({ thing, workspace, caller, self }) => {
			const store = self.get(TelegramStore, {});
			const secrets = self.get(Secrets, {});
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const rows = self.liveQuery(store.bots.one, { bot: thing }, { first: 1 });
			const links = self.liveQuery(store.links.ofBot, { bot: thing }, { first: EVERY });
			const row = <T extends JsonValue>(of: (row: BotRow) => T, none: T) =>
				self.derive([rows], ([{ rows: found }]) => (found[0] === undefined ? none : of(found[0])));
			/** The bot's row, with a token. */
			const ready = async (ctx: Ctx<PiRoamPrincipal>): Promise<BotRow> => {
				const now = await store.bot({ bot: thing }, ctx);
				if (now === null || now.secret === "")
					throw invalid("args", "telegram: the bot has no token", { message: messages.message("noToken") });
				return now;
			};
			return {
				status: () => row(statusOf, NEW),
				allowed: () => row(({ allowed }) => allowed, []),
				refused: () => row(({ refused }) => refused, []),
				seen: () => row(({ seen }) => seen, []),
				links: () =>
					self.derive([links], ([{ rows: found }]) =>
						found.map(({ chat, topic, title, session, problem }) => ({ chat, topic, title, session, problem })),
					),
				setToken: async ({ token }, ctx) => {
					const given = token.trim();
					if (!isToken(given))
						throw invalid("args", "telegram: no bot token", { message: messages.message("badToken") });
					const me = await new BotApi(given).getMe(ctx.abortSignal).catch((error: unknown) => {
						throw refusedToken(error);
					});
					const secret = await secrets.put({ thing, value: new TextEncoder().encode(given) }, ctx);
					const replaced = await store.setSecret(
						{ bot: thing, home: workspace, secret, botId: me.id, username: me.username ?? "" },
						ctx,
					);
					if (replaced !== "") await secrets.remove({ thing, token: replaced }, ctx);
					return null;
				},
				clearToken: async (ctx: Context) => {
					await store.setSecret({ bot: thing, home: workspace, secret: "", botId: 0, username: "" }, ctx);
					await secrets.keepOnly({ thing }, ctx);
					return null;
				},
				setEnabled: ({ enabled }, ctx) => store.setEnabled({ bot: thing, home: workspace, enabled }, ctx),
				allow: ({ id, label }, ctx) =>
					store.allow({ bot: thing, allowed: { id, label: label.trim() || String(id) } }, ctx),
				disallow: ({ id }, ctx) => store.disallow({ bot: thing, id }, ctx),
				clearRefused: (ctx: Context) => store.clearRefused({ bot: thing }, ctx),
				link: async ({ chat, topic, title, session, newTopic }, ctx) => {
					if (caller.kind !== "person")
						throw forbidden("telegram: only a person links a chat", { message: messages.message("peopleOnly") });
					const { person } = caller;
					const now = await ready(ctx);
					// Only a chat the bot heard an allowed sender in, one on the list or one linked before: an id typed by
					// hand could send a session's answers to a stranger.
					const known =
						now.allowed.some(({ id }) => id === chat) ||
						now.seen.some((one) => one.chat === chat && (newTopic || one.topic === topic)) ||
						(await store.linkAt({ bot: thing, chat, topic }, ctx)) !== null;
					if (!known)
						throw invalid("args", `telegram: chat ${chat} isn't known`, {
							message: messages.message("notAllowedChat"),
						});
					const cursor = await runtime.value.host.root(async (root) => {
						const access = await accessOf(things, session, person, root);
						if (access.kind !== "in" || !access.ticks.includes("send"))
							throw forbidden(`telegram: ${person} may not send to session ${session}`, {
								message: messages.message("mayNotSend"),
							});
						return cursorOf(session, access.agentThing, root);
					}, ctx);
					let at = { topic, title };
					/** Runs `use` with the bot's own calls to Telegram. */
					const asBot = <T>(use: (api: BotApi) => Promise<T>) =>
						withSecret(
							secrets,
							{ thing, token: now.secret },
							(bytes) => use(new BotApi(new TextDecoder().decode(bytes))),
							ctx,
						);
					if (newTopic) {
						const place = await ctx.get(Workspace, { workspace: session });
						const { name } = place.info.value;
						const made = await asBot((api) => api.createTopic(chat, name, ctx.abortSignal)).catch(
							(error: unknown) => {
								if (!(error instanceof TelegramError)) throw error;
								throw invalid("args", error.message, { message: messages.message("noTopic") });
							},
						);
						at = { topic: made, title: `${title} › ${name}`.slice(0, 200) };
					}
					try {
						await store.link(
							{ bot: thing, chat, ...at, session, by: person, ...cursor, at: NEVER, overs: [], problem: null },
							ctx,
						);
					} catch (error) {
						// No topic stays behind that is linked to nothing.
						if (newTopic) {
							await asBot((api) => api.deleteTopic({ chat, topic: at.topic })).catch((left: unknown) =>
								reportError(`telegram: ${thing}: topic ${at.topic} stays`, left, ctx),
							);
						}
						throw error;
					}
					return null;
				},
				unlink: ({ chat, topic }, ctx) => store.unlink({ bot: thing, chat, topic }, ctx),
			};
		},
		making: async ({ thing, workspace }, ctx) => {
			await (await ctx.get(TelegramStore, {})).add({ bot: thing, home: workspace }, ctx);
		},
		// The vault's secrets go with the thing.
		deleted: async (thing, ctx) => {
			await (await ctx.get(TelegramStore, {})).remove({ bot: thing }, ctx);
		},
	});

	contribute(host, telegramPlugin.id("bridge"), (self) => {
		const store = self.get(TelegramStore, {});
		const secrets = self.get(Secrets, {});
		const things = self.get(Things, {});
		const runtime = self.registry(ServerRuntime);
		const machines = self.registry(MachineConnections);
		const open = effectsOpen(self, TelegramBot.name);
		const bots = self.liveQuery(store.bots.all, {}, { first: EVERY });
		const links = self.liveQuery(store.links.all, {}, { first: EVERY });
		self.contribute(SessionRemoved, async (session, ctx) => {
			await store.forgetSession({ session }, ctx);
		});
		self.onLive(async (ctx) => {
			const bridge: Bridge = {
				host: runtime.value.host,
				store,
				things,
				keep: () => machines.value,
				drafts: new Map(),
				stopped: new Set(),
			};
			const runs = new Runs(ctx);
			/**
			 * Runs `use` with bot `bot`'s token. While the token can't be read the run waits and tries again, and the bot's
			 * own run (`polls`) says so on the bot.
			 */
			const withToken =
				(bot: TelegramBotId, token: string, polls: boolean, use: (api: BotApi, runCtx: Context) => Promise<void>) =>
				async (runCtx: Context) => {
					for (let failures = 0; ; failures++) {
						let api: BotApi;
						try {
							api = await apiOf(secrets, bot, token, runCtx);
						} catch (error) {
							if (runCtx.abortSignal?.aborted === true) return;
							if (failures === 0) reportError(`telegram: ${bot}: its token can't be read`, error, runCtx);
							const problem = valueUnavailable(error) ? "token-lost" : "failed";
							if (polls) await store.setPolled({ bot, listening: false, problem }, runCtx);
							await sleep(Math.min(TOKEN_MS * 2 ** failures, TOKEN_MAX_MS), runCtx);
							continue;
						}
						return await use(api, runCtx);
					}
				};
			const sync = () => {
				const wanted = new Map<string, (runCtx: Context) => Promise<void>>();
				const on = new Map<TelegramBotId, string>();
				for (const { bot, enabled, secret } of open.value ? bots.value.rows : []) {
					if (!enabled || secret === "") continue;
					on.set(bot, secret);
					wanted.set(
						`${bot} ${secret}`,
						withToken(bot, secret, true, (api, runCtx) => listen(bridge, bot, api, runCtx)),
					);
				}
				for (const { bot, chat, topic, session, by } of links.value.rows) {
					const secret = on.get(bot);
					if (secret === undefined) continue;
					const key = { bot, chat, topic };
					wanted.set(
						`${bot} ${secret} ${chat} ${topic} ${session} ${by}`,
						withToken(bot, secret, false, (api, runCtx) => follow(bridge, key, session, api, runCtx)),
					);
				}
				runs.sync(wanted);
			};
			const watches = [await bots.watch(ctx), await links.watch(ctx), await open.watch(ctx)];
			try {
				for (const watch of watches) watch.start(async () => sync());
				sync();
				await untilAborted(ctx);
			} finally {
				await runs.stop();
				for (const watch of watches) await watch.stop();
			}
		});
	});
});

/** The runs going on, by what they are for: one starts when it is first wanted and is stopped once it isn't. */
class Runs {
	readonly #ctx: Context;
	readonly #going = new Map<string, { readonly cancel: () => void; readonly done: Promise<void> }>();

	constructor(ctx: Context) {
		this.#ctx = ctx;
	}

	sync(wanted: ReadonlyMap<string, (ctx: Context) => Promise<void>>): void {
		for (const [key, { cancel }] of this.#going) {
			if (wanted.has(key)) continue;
			this.#going.delete(key);
			cancel();
		}
		for (const [key, run] of wanted) {
			if (this.#going.has(key)) continue;
			const { context, cancel } = withCancel(this.#ctx);
			// A run that ended by itself (a refused token, a link gone) stays listed: only a change starts another.
			const done = run(context).catch((error: unknown) => {
				if (context.abortSignal?.aborted !== true) reportError(`telegram: ${key.split(" ")[0]}`, error, context);
			});
			this.#going.set(key, { cancel, done });
		}
	}

	async stop(): Promise<void> {
		const going = [...this.#going.values()];
		this.#going.clear();
		for (const { cancel } of going) cancel();
		await Promise.all(going.map(({ done }) => done));
	}
}

/** The Bot API with bot `bot`'s token, read from the vault. */
async function apiOf(
	secrets: Reference<typeof Secrets>,
	bot: TelegramBotId,
	token: string,
	ctx: Context,
): Promise<BotApi> {
	return withSecret(secrets, { thing: bot, token }, (bytes) => new BotApi(new TextDecoder().decode(bytes)), ctx);
}

/** A cursor's time that no activity is older than: the first look reads what was said since the link was made. */
const NEVER = 0 as BotRow["refused"][number]["at"];

const NEW: BotStatus = { state: "new", username: null, enabled: true, problem: null };

/** A bot's row as people see it: no reference to its token. */
function statusOf({ secret, username, enabled, listening, problem }: BotRow): BotStatus {
	const name = username === "" ? null : username;
	if (secret === "") return { state: "new", username: null, enabled, problem: null };
	if (!enabled) return { state: "off", username: name, enabled, problem: null };
	const state = listening ? "listening" : problem === null ? "connecting" : "failing";
	return { state, username: name, enabled, problem: listening ? null : problem };
}

/** Why Telegram didn't take a token, for whoever pasted it. */
function refusedToken(error: unknown): unknown {
	if (!(error instanceof TelegramError)) return error;
	const key = error.code === 401 || error.code === 404 ? "tokenRefused" : "telegramUnreachable";
	return invalid("args", error.message, { message: messages.message(key) });
}
