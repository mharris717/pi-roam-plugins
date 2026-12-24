// The Telegram Bot API as the bridge uses it: typed calls over `fetch`, no library. The token is part of every
// request's address, so no error of this module carries an address or a cause: only the method, Telegram's own code and
// its description. `PI_ROAM_TELEGRAM_API` names another Bot API server (Telegram's own, self-hosted): whoever starts
// Pi's server sets it, never a person in Settings, since every bot's token goes there.

/** Telegram's Bot API server. */
export const TELEGRAM_API = "https://api.telegram.org";

/** What a bot may download through `getFile`, and send as a photo and as any other file, in bytes. */
export const MAX_DOWNLOAD = 20 * 1024 * 1024;
export const MAX_PHOTO = 10 * 1024 * 1024;
export const MAX_UPLOAD = 50 * 1024 * 1024;
/** The longest message, in UTF-16 units once its markup is taken out. */
export const MAX_TEXT = 4096;

/** How long one long poll stays open, in seconds, and how much longer a request may take before it is given up. */
const POLL_SECONDS = 25;
const REQUEST_MS = 60_000;

export type TelegramUser = {
	readonly id: number;
	readonly is_bot: boolean;
	readonly first_name: string;
	readonly last_name?: string;
	readonly username?: string;
};

export type TelegramChat = {
	readonly id: number;
	readonly type: "private" | "group" | "supergroup" | "channel";
	readonly title?: string;
	readonly username?: string;
	readonly first_name?: string;
	readonly last_name?: string;
	readonly is_forum?: boolean;
};

export type TelegramFile = {
	readonly file_id: string;
	readonly file_size?: number;
	readonly file_name?: string;
	readonly mime_type?: string;
};

export type TelegramMessage = {
	readonly message_id: number;
	readonly from?: TelegramUser;
	readonly sender_chat?: TelegramChat;
	readonly chat: TelegramChat;
	readonly message_thread_id?: number;
	readonly is_topic_message?: boolean;
	readonly text?: string;
	readonly caption?: string;
	readonly photo?: readonly TelegramFile[];
	readonly document?: TelegramFile;
	readonly audio?: TelegramFile;
	readonly voice?: TelegramFile;
	readonly video?: TelegramFile;
	readonly video_note?: TelegramFile;
	readonly animation?: TelegramFile;
	readonly sticker?: unknown;
	readonly location?: unknown;
	readonly contact?: unknown;
	readonly poll?: unknown;
	readonly reply_to_message?: TelegramMessage;
	readonly forum_topic_created?: { readonly name: string };
	/** The part of the message answered to that its writer picked. */
	readonly quote?: { readonly text: string };
	/** The album a photo or file came in: each of its parts is a message of its own. */
	readonly media_group_id?: string;
	readonly migrate_to_chat_id?: number;
};

/** Someone pressed Stop on the draft of an answer. */
export type DraftStopped = {
	readonly chat: TelegramChat;
	readonly message_thread_id?: number;
	readonly draft_id: number;
};

export type TelegramUpdate = {
	readonly update_id: number;
	readonly message?: TelegramMessage;
	readonly stopped_message_generation?: DraftStopped;
};

/** Where a message goes: a chat, and a topic in it (0: none). */
export type Place = { readonly chat: number; readonly topic: number };

/** A file to send. */
export type Outgoing = { readonly name: string; readonly bytes: Uint8Array; readonly mimeType: string };

/** A call Telegram refused (`code` its error code), or that never got an answer (`code` 0). */
export class TelegramError extends Error {
	override readonly name = "TelegramError";
	readonly code: number;
	/** How long Telegram asks to wait, in seconds. */
	readonly retryAfter: number | undefined;
	/** The new id of a group that became a supergroup. */
	readonly migratedTo: number | undefined;

	constructor(
		method: string,
		code: number,
		description: string,
		more: { readonly retryAfter?: number | undefined; readonly migratedTo?: number | undefined } = {},
	) {
		super(`telegram: ${method}: ${code === 0 ? "" : `${code} `}${description}`);
		this.code = code;
		this.retryAfter = more.retryAfter;
		this.migratedTo = more.migratedTo;
	}

	/** Whether the same call may go through later: no answer, too many requests, or Telegram's own failure. */
	get passing(): boolean {
		return this.code === 0 || this.code === 429 || this.code >= 500;
	}
}

type Answer = {
	readonly ok: boolean;
	readonly result?: unknown;
	readonly error_code?: number;
	readonly description?: string;
	readonly parameters?: { readonly retry_after?: number; readonly migrate_to_chat_id?: number };
};

/** The Bot API server this Pi uses: `PI_ROAM_TELEGRAM_API` where it is set. */
export function apiServer(): string {
	return (process.env.PI_ROAM_TELEGRAM_API || TELEGRAM_API).replace(/\/+$/, "");
}

/** A bot's token, as BotFather writes them. */
export function isToken(text: string): boolean {
	return /^[0-9]{3,20}:[A-Za-z0-9_-]{20,100}$/.test(text);
}

/** The Bot API for one token. */
export class BotApi {
	readonly #token: string;
	readonly #server: string;

	constructor(token: string, server: string = apiServer()) {
		this.#token = token;
		this.#server = server;
	}

	getMe(signal?: AbortSignal): Promise<TelegramUser> {
		return this.#call("getMe", {}, signal);
	}

	/** Whether this server takes the update that says Stop was pressed: one that knows no such kind may refuse the poll. */
	#stops = true;

	/** The updates from `offset` on: at once when there are any, else once one comes, with `wait`, or the poll's time is up. */
	async getUpdates(offset: number, wait: boolean, signal?: AbortSignal): Promise<readonly TelegramUpdate[]> {
		const poll = (kinds: readonly string[]): Promise<readonly TelegramUpdate[]> =>
			this.#call(
				"getUpdates",
				{ offset, timeout: wait ? POLL_SECONDS : 0, allowed_updates: kinds },
				signal,
				REQUEST_MS + POLL_SECONDS * 1000,
			);
		if (!this.#stops) return poll(["message"]);
		try {
			return await poll(["message", "stopped_message_generation"]);
		} catch (error) {
			if (!(error instanceof TelegramError) || error.code !== 400) throw error;
			this.#stops = false;
			return poll(["message"]);
		}
	}

	/** Sends `text`, as Telegram's HTML when `html`. */
	async sendMessage(to: Place, text: string, html: boolean, signal?: AbortSignal): Promise<void> {
		await this.#call(
			"sendMessage",
			{
				...placed(to),
				text,
				...(html ? { parse_mode: "HTML" } : {}),
				link_preview_options: { is_disabled: true },
			},
			signal,
		);
	}

	/** Sends a photo, or with `sendDocument` a file as it is. */
	async sendFile(
		method: "sendPhoto" | "sendDocument",
		to: Place,
		file: Outgoing,
		signal?: AbortSignal,
	): Promise<void> {
		const form = new FormData();
		for (const [key, value] of Object.entries(placed(to))) form.set(key, String(value));
		// Copied: a `Blob` takes no view of a shared buffer.
		const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mimeType });
		form.set(method === "sendPhoto" ? "photo" : "document", blob, file.name);
		await this.#call(method, form, signal, REQUEST_MS * 5);
	}

	async sendTyping(to: Place, signal?: AbortSignal): Promise<void> {
		await this.#call("sendChatAction", { ...placed(to), action: "typing" }, signal);
	}

	/**
	 * Shows `text` in a private chat as the draft of an answer still being written, with a Stop button; without words it
	 * says that the bot is thinking. It goes by itself after 30 seconds, or once the bot sends a message.
	 */
	async sendDraft(to: Place, draft: number, text: string, html: boolean, signal?: AbortSignal): Promise<void> {
		await this.#call(
			"sendMessageDraft",
			{ ...placed(to), draft_id: draft, text, ...(html ? { parse_mode: "HTML" } : {}), can_stop: true },
			signal,
		);
	}

	/** Sets what the bot's command menu offers. */
	async setCommands(
		commands: readonly { readonly command: string; readonly description: string }[],
		signal?: AbortSignal,
	): Promise<void> {
		await this.#call("setMyCommands", { commands }, signal);
	}

	/** Makes a forum topic in group `chat`; its id. */
	async createTopic(chat: number, name: string, signal?: AbortSignal): Promise<number> {
		const made: { readonly message_thread_id: number } = await this.#call(
			"createForumTopic",
			// Telegram's bound on a topic's name.
			{ chat_id: chat, name: name.slice(0, 128) },
			signal,
		);
		return made.message_thread_id;
	}

	/** Deletes a forum topic with what is in it. */
	async deleteTopic({ chat, topic }: Place, signal?: AbortSignal): Promise<void> {
		await this.#call("deleteForumTopic", { chat_id: chat, message_thread_id: topic }, signal);
	}

	/** A file's bytes; refused past `MAX_DOWNLOAD`. */
	async download(file: string, signal?: AbortSignal): Promise<Uint8Array> {
		const { file_path: path }: { readonly file_path?: string } = await this.#call(
			"getFile",
			{ file_id: file },
			signal,
		);
		if (path === undefined) throw new TelegramError("getFile", 0, "no file path");
		const response = await this.#fetch("file", `/file/bot${this.#token}/${path}`, {}, signal, REQUEST_MS * 5);
		if (!response.ok || response.body === null) throw new TelegramError("file", response.status, "not sent");
		const parts: Uint8Array[] = [];
		let size = 0;
		try {
			for await (const part of response.body) {
				size += part.length;
				if (size > MAX_DOWNLOAD) throw new TelegramError("file", 413, "too big");
				parts.push(part);
			}
		} catch (error) {
			throw error instanceof TelegramError ? error : new TelegramError("file", 0, "cut off");
		}
		return Buffer.concat(parts);
	}

	async #call<T>(
		method: string,
		body: FormData | Record<string, unknown>,
		signal: AbortSignal | undefined,
		timeout = REQUEST_MS,
	): Promise<T> {
		const init: RequestInit =
			body instanceof FormData
				? { method: "POST", body }
				: { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } };
		const response = await this.#fetch(method, `/bot${this.#token}/${method}`, init, signal, timeout);
		const answer = (await response.json().catch(() => undefined)) as Answer | undefined;
		if (answer?.ok === true) return answer.result as T;
		throw new TelegramError(
			method,
			answer?.error_code ?? (response.ok ? 0 : response.status),
			// A server that isn't Telegram's could echo the address back.
			(answer?.description ?? "no answer of the Bot API's")
				.replaceAll(this.#token, "<token>")
				.slice(0, 300),
			{ retryAfter: answer?.parameters?.retry_after, migratedTo: answer?.parameters?.migrate_to_chat_id },
		);
	}

	async #fetch(
		method: string,
		path: string,
		init: RequestInit,
		signal: AbortSignal | undefined,
		timeout: number,
	): Promise<Response> {
		const late = AbortSignal.timeout(timeout);
		try {
			return await fetch(`${this.#server}${path}`, {
				...init,
				// A redirect would carry the token to an address nobody chose.
				redirect: "error",
				signal: signal === undefined ? late : AbortSignal.any([signal, late]),
			});
		} catch (error) {
			if (signal?.aborted === true) throw signal.reason ?? error;
			// Without its cause: `fetch`'s own words may hold the address.
			throw new TelegramError(method, 0, late.aborted ? "timed out" : "unreachable");
		}
	}
}

/** `to` as the methods take it: a topic only where there is one. */
function placed({ chat, topic }: Place): { chat_id: number; message_thread_id?: number } {
	return topic === 0 ? { chat_id: chat } : { chat_id: chat, message_thread_id: topic };
}
