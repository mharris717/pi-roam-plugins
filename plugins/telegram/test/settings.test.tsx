import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type EpochMs, invalid, type SessionId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { Settings, type SettingsTarget } from "@earendil-works/pi-roam/v1/web";
import { within as inside, waitFor } from "@testing-library/dom";
import {
	type Allowed,
	type BotStatus,
	type Link,
	messages,
	type Refused,
	type SeenChat,
	TelegramBot,
} from "../contract.ts";
import telegramWeb from "../web.tsx";

const pi = ids.workspace("pi");
const bot = ids.thing("bot1", TelegramBot);
const session = ids.workspace("errands");
const other = ids.workspace("bills");
const TARGET: SettingsTarget = { kind: "thing", workspace: pi, thing: bot };
const LISTENING: BotStatus = { state: "listening", username: "roam_bot", enabled: true, problem: null };

function Face() {
	return <Settings target={TARGET} />;
}

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

type Start = {
	readonly status?: BotStatus;
	readonly allowed?: Allowed[];
	readonly refused?: Refused[];
	readonly links?: Link[];
	readonly seen?: SeenChat[];
	readonly ticks?: readonly string[];
	/** Refuses every call with this message's text. */
	readonly refusing?: "tokenRefused" | "mayNotSend";
};

/** The bot's Settings face on a page whose server records each call and answers it. */
async function opened(start: Start) {
	const status = standInValue<BotStatus>(start.status ?? LISTENING);
	const allowed = standInValue<Allowed[]>(start.allowed ?? []);
	const refused = standInValue<Refused[]>(start.refused ?? []);
	const links = standInValue<Link[]>(start.links ?? []);
	const seen = standInValue<SeenChat[]>(start.seen ?? []);
	const calls: { readonly name: string; readonly args: unknown }[] = [];
	const record = (name: string) => async (args: unknown) => {
		calls.push({ name, args });
		if (start.refusing !== undefined) throw invalid("args", "refused", { message: messages.message(start.refusing) });
		return null;
	};
	const bare = (name: string) => async () => {
		calls.push({ name, args: undefined });
		return null;
	};
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				role: "admin",
				name: "Root",
				things: [{ thing: bot, kind: TelegramBot.name, name: "Bot", ticks: start.ticks ?? ["read", "edit"] }],
				children: [
					{ workspace: session, kind: SessionWorkspace.name, name: "Errands", role: "admin" },
					{ workspace: other, kind: SessionWorkspace.name, name: "Bills", role: "admin" },
				],
			},
			serve: [
				standIn(TelegramBot, ({ self }) => ({
					status: () => status.watch(self),
					allowed: () => allowed.watch(self),
					refused: () => refused.watch(self),
					links: () => links.watch(self),
					seen: () => seen.watch(self),
					setToken: record("setToken"),
					clearToken: bare("clearToken"),
					setEnabled: record("setEnabled"),
					allow: record("allow"),
					disallow: record("disallow"),
					clearRefused: bare("clearRefused"),
					link: record("link"),
					unlink: record("unlink"),
				})),
			],
			builtIns: ["things"],
			facets: [{ name: "rcarmo.telegram", facet: telegramWeb }],
			address: "/",
		},
		context,
	);
	page.render(<Face />);
	return { page, calls, status };
}

const at = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

describe("the bot's settings", () => {
	it("asks a new bot's admin for the token, sends it once and shows it nowhere after", async () => {
		const { page, calls, status } = await opened({ status: { ...LISTENING, state: "new", username: null } });
		await page.screen.findByText("Needs a token");
		const field = at<HTMLInputElement>("[data-telegram-token-field]")!;
		assert.equal(field.type, "password");
		await page.user.click(field);
		await page.user.paste("123456:secret");
		await page.user.click(await page.screen.findByRole("button", { name: "Connect" }));
		await waitFor(() => assert.deepEqual(calls, [{ name: "setToken", args: { token: "123456:secret" } }]));
		status.set(LISTENING);
		await page.screen.findByText("Listening");
		await page.screen.findByText("@roam_bot");
		assert.ok(at("[data-telegram-token-field]") === null);
		assert.ok(!document.body.innerHTML.includes("123456:secret"));
		assert.deepEqual(page.errors, []);
	});

	it("keeps a refused token in the field and says why", async () => {
		const { page } = await opened({ status: { ...LISTENING, state: "new" }, refusing: "tokenRefused" });
		await waitFor(() => assert.ok(at("[data-telegram-token-field]") !== null));
		await page.user.type(at("[data-telegram-token-field]")!, "123456:wrong");
		await page.user.click(await page.screen.findByRole("button", { name: "Connect" }));
		await page.screen.findByText("Telegram refused this token.");
		assert.equal(at<HTMLInputElement>("[data-telegram-token-field]")!.value, "123456:wrong");
	});

	it("asks before it removes the token, and turns listening off", async () => {
		const { page, calls } = await opened({});
		await page.user.click(await page.screen.findByRole("button", { name: "Remove token" }));
		assert.deepEqual(calls, []);
		await page.user.click(await page.screen.findByRole("button", { name: "Remove it" }));
		await waitFor(() => assert.deepEqual(calls, [{ name: "clearToken", args: undefined }]));
		await page.user.click(at("[data-telegram-enabled]")!);
		await waitFor(() => assert.deepEqual(calls.at(-1), { name: "setEnabled", args: { enabled: false } }));
	});

	it("allows an id typed by hand, one refused lately, and takes one off", async () => {
		const { page, calls } = await opened({
			allowed: [{ id: -100, label: "Team" }],
			refused: [{ id: 666, label: "Eve", chat: "Team", at: 0 as EpochMs }],
		});
		await page.screen.findByText("Everyone in this group · -100");
		await page.screen.findByText("666 · in Team");
		await page.user.click(await page.screen.findByRole("button", { name: "Allow Eve" }));
		await page.user.click(await page.screen.findByRole("button", { name: "Remove Team" }));
		await page.user.click(await page.screen.findByText("Allow a Telegram id"));
		const field = await waitFor(() => {
			const found = at("[data-telegram-allow-id]");
			assert.ok(found !== null);
			return found;
		});
		await page.user.type(field, "@ann");
		await page.user.click(at("[data-telegram-allow-save]")!);
		await page.screen.findByText(/A Telegram id is a whole number/);
		await page.user.clear(field);
		await page.user.type(field, "501");
		await page.user.type(at("[data-telegram-allow-label]")!, "Ann");
		await page.user.click(at("[data-telegram-allow-save]")!);
		await waitFor(() =>
			assert.deepEqual(calls, [
				{ name: "allow", args: { id: 666, label: "Eve" } },
				{ name: "disallow", args: { id: -100 } },
				{ name: "allow", args: { id: 501, label: "Ann" } },
			]),
		);
	});

	it("links a chat to a session found by name, in a new topic when asked", async () => {
		const { page, calls } = await opened({
			allowed: [{ id: 501, label: "Ann" }],
			seen: [{ chat: -200, topic: 0, title: "Team", forum: true }],
			links: [
				{ chat: 501, topic: 0, title: "Ann Lee", session: other as unknown as SessionId, problem: "chat-refused" },
			],
		});
		await page.screen.findByText("Bills · Telegram won't let the bot write here.");
		await page.user.click(await page.screen.findByRole("button", { name: "Link Team to a session" }));
		const sheet = await waitFor(() => {
			const found = at<HTMLElement>("[data-telegram-link-sheet]");
			assert.ok(found !== null);
			return found;
		});
		await inside(sheet).findByText("Bills");
		await page.user.type(await inside(sheet).findByPlaceholderText("Filter sessions"), "err");
		await waitFor(() => assert.ok(inside(sheet).queryByText("Bills") === null));
		await page.user.click(at("[data-telegram-new-topic]")!);
		await page.user.click(await inside(sheet).findByText("Errands"));
		await waitFor(() =>
			assert.deepEqual(calls, [
				{ name: "link", args: { chat: -200, topic: 0, title: "Team", session, newTopic: true } },
			]),
		);
		await waitFor(() => assert.ok(at("[data-telegram-link-sheet]") === null, "closed once linked"));
		await page.user.click(await page.screen.findByRole("button", { name: "Unlink Ann Lee" }));
		await waitFor(() => assert.deepEqual(calls.at(-1), { name: "unlink", args: { chat: 501, topic: 0 } }));
	});

	it("says which linked chats get no answers, because nobody there is allowed", async () => {
		const link = { topic: 0, session: other as unknown as SessionId, problem: null };
		const { page } = await opened({
			allowed: [{ id: 502, label: "Bob" }],
			links: [
				{ ...link, chat: 501, title: "Ann Lee" },
				{ ...link, chat: -200, title: "Team" },
			],
		});
		await page.screen.findByText("Bills · Nobody here may write, and no answers are sent.");
		assert.equal(page.screen.getAllByText(/Nobody here may write/).length, 1);
	});

	it("shows a refused link's reason in the sheet, which stays", async () => {
		const { page } = await opened({
			seen: [{ chat: 501, topic: 0, title: "Ann Lee", forum: false }],
			refusing: "mayNotSend",
		});
		await page.user.click(await page.screen.findByRole("button", { name: "Link Ann Lee to a session" }));
		assert.ok(at("[data-telegram-new-topic]") === null, "no topics in a private chat");
		await page.user.click(await page.screen.findByText("Errands"));
		await page.screen.findByText("You may not send to this session.");
		assert.ok(at("[data-telegram-link-sheet]") !== null);
	});

	it("shows a reader everything and offers nothing, and follows a tick taken away", async () => {
		const start = {
			status: { ...LISTENING, state: "failing", problem: "conflict" },
			allowed: [{ id: 501, label: "Ann" }],
			refused: [{ id: 666, label: "Eve", chat: "", at: 0 as EpochMs }],
			links: [{ chat: 501, topic: 0, title: "Ann Lee", session: session as unknown as SessionId, problem: null }],
			seen: [{ chat: -200, topic: 0, title: "Team", forum: true }],
		} as const satisfies Start;
		const { page } = await opened({
			...start,
			allowed: [...start.allowed],
			refused: [...start.refused],
			links: [...start.links],
			seen: [...start.seen],
		});
		await waitFor(() => assert.ok(at('[data-telegram-settings="edit"]') !== null));
		page.behavior.setTicks(bot, ["read"]);
		await waitFor(() => assert.ok(at('[data-telegram-settings="read"]') !== null));
		const part = at<HTMLElement>("[data-telegram-settings]")!;
		assert.equal(inside(part).queryAllByRole("button").length, 0);
		assert.equal(part.querySelectorAll("input").length, 0);
		await inside(part).findByText(/Something else reads this bot's messages/);
		await inside(part).findByText("Errands");
		assert.deepEqual(page.errors, []);
	});
});
