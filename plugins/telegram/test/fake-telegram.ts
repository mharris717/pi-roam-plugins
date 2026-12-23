// A stand-in for Telegram's Bot API server on this machine: updates a test writes are handed to the bot's long poll,
// confirmed by its next offset as Telegram does, and what the bot sends is recorded. It holds the bot to Telegram's own
// rules where the bridge could break them: one poll at a time (409), the allowed HTML tags closed in order (400), at
// most 4096 characters a message (400).

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TelegramMessage } from "../bot-api.ts";

/** One call the bot made: the method, its fields, and an uploaded file. */
export type Call = {
	readonly method: string;
	readonly body: Readonly<Record<string, unknown>>;
	readonly file?: { readonly name: string; readonly type: string; readonly bytes: Buffer };
};

/** What a call is refused with, once or until it is taken away. */
export type Refusal = {
	readonly code: number;
	readonly description: string;
	readonly parameters?: { readonly retry_after?: number; readonly migrate_to_chat_id?: number };
};

export type FakeTelegram = {
	readonly url: string;
	readonly token: string;
	readonly calls: Call[];
	/** The messages and files the bot sent, in order. */
	readonly sent: () => Call[];
	/** Presses Stop on draft `draft`; its update's id. */
	readonly pressStop: (chat: TelegramMessage["chat"], draft: number) => number;
	/** Writes `message` to the bot; its update's id. */
	readonly write: (message: Partial<TelegramMessage> & Pick<TelegramMessage, "chat">) => number;
	/** The offset the last poll asked from: every update before it is confirmed. */
	readonly offset: () => number;
	/** Files `getFile` finds, by id. */
	readonly files: Map<string, Buffer>;
	/** Refuses the next `times` calls of `method`. */
	readonly refuse: (method: string, refusal: Refusal, times?: number) => void;
	/** Takes `token` for the bot's from now on; the last one is refused. */
	readonly renew: (token: string) => void;
	readonly close: () => Promise<void>;
};

export const TOKEN = `123456:${"A".repeat(30)}test`;

export async function fakeTelegram(): Promise<FakeTelegram> {
	let token = TOKEN;
	let nextUpdate = 1000;
	let offset = 0;
	let updates: { update_id: number; message?: unknown; stopped_message_generation?: unknown }[] = [];
	let polling: { readonly end: (refused?: Refusal) => void } | undefined;
	const calls: Call[] = [];
	const files = new Map<string, Buffer>();
	const refusals = new Map<string, { readonly refusal: Refusal; times: number }>();
	let topics = 40;

	const answer = (response: ServerResponse, result: unknown) => {
		response.setHeader("content-type", "application/json");
		response.end(JSON.stringify({ ok: true, result }));
	};
	const refused = (response: ServerResponse, { code, description, parameters }: Refusal) => {
		response.statusCode = code;
		response.setHeader("content-type", "application/json");
		response.end(JSON.stringify({ ok: false, error_code: code, description, parameters }));
	};

	const poll = (response: ServerResponse, from: number, seconds: number) => {
		polling?.end({ code: 409, description: "Conflict: terminated by other getUpdates request" });
		offset = from;
		updates = updates.filter(({ update_id: id }) => id >= from);
		if (updates.length > 0 || seconds === 0) return answer(response, updates);
		const timer = setTimeout(() => mine.end(), seconds * 1000);
		const mine = {
			end: (refusal?: Refusal) => {
				clearTimeout(timer);
				if (polling === mine) polling = undefined;
				if (refusal === undefined) answer(response, updates);
				else refused(response, refusal);
			},
		};
		polling = mine;
		response.on("close", () => {
			clearTimeout(timer);
			if (polling === mine) polling = undefined;
		});
	};

	const server = createServer(async (request, response) => {
		const [, bot, method = "", ...rest] = (request.url ?? "").split("/");
		if (bot === "file") {
			const bytes = method === `bot${token}` ? files.get(rest.join("/")) : undefined;
			if (bytes === undefined) return refused(response, { code: 404, description: "Not Found" });
			return response.end(bytes);
		}
		const call = await callOf(method, request);
		if (bot !== `bot${token}`) return refused(response, { code: 401, description: "Unauthorized" });
		calls.push(call);
		const waiting = refusals.get(method);
		if (waiting !== undefined) {
			if (--waiting.times === 0) refusals.delete(method);
			return refused(response, waiting.refusal);
		}
		switch (method) {
			case "getMe":
				return answer(response, { id: 123456, is_bot: true, first_name: "Roam", username: "roam_test_bot" });
			case "getUpdates":
				return poll(response, Number(call.body.offset), Number(call.body.timeout));
			case "getFile":
				return files.has(String(call.body.file_id))
					? answer(response, { file_id: call.body.file_id, file_path: call.body.file_id })
					: refused(response, { code: 400, description: "Bad Request: file is too big" });
			case "createForumTopic":
				return answer(response, { message_thread_id: ++topics, name: call.body.name });
			case "sendMessage": {
				const problem = problemOf(String(call.body.text), call.body.parse_mode === "HTML");
				if (problem !== undefined) return refused(response, { code: 400, description: `Bad Request: ${problem}` });
				return answer(response, { message_id: calls.length });
			}
			case "sendMessageDraft": {
				const { chat_id: chat, draft_id: draft, text = "", parse_mode: mode } = call.body;
				const problem =
					Number(chat) < 0 || !draft
						? "a draft needs a private chat and an id"
						: String(text) === ""
							? undefined
							: problemOf(String(text), mode === "HTML");
				if (problem !== undefined) return refused(response, { code: 400, description: `Bad Request: ${problem}` });
				return answer(response, true);
			}
			default:
				return answer(response, true);
		}
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		token,
		calls,
		sent: () => calls.filter(({ method }) => ["sendMessage", "sendPhoto", "sendDocument"].includes(method)),
		write: (message) => {
			const id = nextUpdate++;
			updates.push({ update_id: id, message: { message_id: id, date: 0, ...message } });
			polling?.end();
			return id;
		},
		pressStop: (chat, draft) => {
			const id = nextUpdate++;
			updates.push({ update_id: id, stopped_message_generation: { chat, draft_id: draft } });
			polling?.end();
			return id;
		},
		offset: () => offset,
		files,
		refuse: (method, refusal, times = 1) => refusals.set(method, { refusal, times }),
		renew: (next) => {
			token = next;
			polling?.end({ code: 401, description: "Unauthorized" });
		},
		close: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}

async function callOf(method: string, request: IncomingMessage): Promise<Call> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	const raw = Buffer.concat(chunks);
	const type = request.headers["content-type"] ?? "";
	if (!type.startsWith("multipart/")) return { method, body: raw.length === 0 ? {} : JSON.parse(raw.toString()) };
	const form = await new Response(raw, { headers: { "content-type": type } }).formData();
	const body: Record<string, unknown> = {};
	let file: Call["file"];
	for (const [key, value] of form) {
		if (typeof value === "string") body[key] = value;
		else file = { name: value.name, type: value.type, bytes: Buffer.from(await value.arrayBuffer()) };
	}
	return file === undefined ? { method, body } : { method, body, file };
}

/** What Telegram has against a message's text; none: it takes it. */
function problemOf(text: string, html: boolean): string | undefined {
	const open: string[] = [];
	let shown = text;
	if (html) {
		for (const [, end, tag] of text.matchAll(/<(\/?)([a-z]+)(?: [^>]*)?>/g)) {
			if (!["b", "i", "s", "a", "code", "pre", "blockquote"].includes(tag!))
				return `can't parse entities: unsupported tag ${tag}`;
			if (end === "") open.push(tag!);
			else if (open.pop() !== tag) return `can't parse entities: unexpected end tag ${tag}`;
		}
		if (open.length > 0) return `can't parse entities: can't find end tag ${open.at(-1)}`;
		shown = text.replace(/<[^>]*>/g, "").replace(/&(lt|gt|amp|quot);/g, "&");
	}
	if (shown.trim() === "") return "message text is empty";
	return shown.length > 4096 ? "message is too long" : undefined;
}
