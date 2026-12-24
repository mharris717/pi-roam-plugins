// A mailbox's Microsoft 365 account (`account.ts`) over Microsoft Graph. Messages are named by their immutable ids, which
// a move keeps. Graph searches words (`$search`) and filters fields (`$filter`), never both at once, so a search with
// words has its `unread` and `flagged` applied here.

import {
	CHECK_MAX,
	type FetchedMail,
	FIRST_CHECK,
	type FoundMail,
	type MailAccount,
	NotThere,
	roleNamed,
	takeEach,
} from "./account.ts";
import { type M365Settings, MESSAGE_BYTES_MAX, type ServerFolder, type ServerSearch } from "./contract.ts";
import { oneLine } from "./eml.ts";
import { GRAPH } from "./m365-sign-in.ts";

const ANSWER_MS = 60_000;
/** The longest a throttled request waits to be tried again. */
const WAIT_MAX_S = 30;
/** The most folders listed. */
const FOLDERS_MAX = 500;
/** The pages one search reads when it has to leave most rows out. */
const SEARCH_PAGES = 5;

/** The folders Graph names itself, by what they are for. */
const WELL_KNOWN: Readonly<Record<Exclude<ServerFolder["role"], "">, string>> = {
	inbox: "inbox",
	drafts: "drafts",
	sent: "sentitems",
	archive: "archive",
	junk: "junkemail",
	trash: "deleteditems",
};

const ROW = "$select=id,subject,from,receivedDateTime,isRead,flag";
const PREFIX = "m365:";
/** What a cursor's `validity` starts with: never `""`, which says that nothing was read. */
const CURSOR = "m365";

/** A refusal by Graph. */
export class GraphRefusal extends Error {
	readonly status: number;
	constructor(status: number, code: string) {
		super(`Microsoft Graph answered HTTP ${status}${code === "" ? "" : ` (${code})`}`);
		this.status = status;
	}
}

type GraphMessage = {
	readonly id: string;
	readonly subject?: string | null;
	readonly from?: { readonly emailAddress?: { readonly name?: string; readonly address?: string } } | null;
	readonly receivedDateTime?: string;
	readonly isRead?: boolean;
	readonly flag?: { readonly flagStatus?: string };
};
type GraphFolder = { readonly id: string; readonly displayName?: string; readonly childFolderCount?: number };
type Page<T> = { readonly value?: readonly T[]; readonly "@odata.nextLink"?: string };

/** An access token; `fresh`: a new one, the last was refused. */
export type TokenOf = (fresh: boolean) => Promise<string>;

type Asked = { readonly method?: string; readonly json?: unknown; readonly mime?: Buffer };

/** Asks Graph for `path`; a refusal is thrown. A throttled request is tried once more when Graph says. */
export async function graph(token: TokenOf, path: string, asked: Asked, signal?: AbortSignal): Promise<Response> {
	const { method = "GET", json, mime } = asked;
	const body = mime?.toString("base64") ?? (json === undefined ? undefined : JSON.stringify(json));
	for (let attempt = 0, fresh = false; ; attempt += 1) {
		const response = await fetch(`${GRAPH}${path}`, {
			method,
			redirect: "error",
			signal: AbortSignal.any([AbortSignal.timeout(ANSWER_MS), ...(signal === undefined ? [] : [signal])]),
			headers: {
				Authorization: `Bearer ${await token(fresh)}`,
				Prefer: 'IdType="ImmutableId"',
				...(body === undefined ? {} : { "Content-Type": mime === undefined ? "application/json" : "text/plain" }),
			},
			...(body === undefined ? {} : { body }),
		});
		if (response.ok) return response;
		const wait = Number(response.headers.get("retry-after") ?? 1);
		const said = (await response.json().catch(() => ({}))) as { readonly error?: { readonly code?: unknown } };
		if (attempt === 0 && response.status === 401) fresh = true;
		else if (attempt === 0 && response.status === 429 && wait <= WAIT_MAX_S) {
			await new Promise((resolve) => setTimeout(resolve, wait * 1_000));
		} else throw new GraphRefusal(response.status, oneLine(String(said.error?.code ?? ""), 100));
	}
}

/** The account of `settings`, opened with `token`; what it does ends when `signal` aborts. */
export function m365Account(settings: M365Settings, token: TokenOf, signal?: AbortSignal): MailAccount {
	const ask = (path: string, asked: Asked = {}) => graph(token, path, asked, signal);
	const read = async <T>(path: string) => (await (await ask(path)).json()) as T;
	/** The page after `page`, as a path; `""`: none, or one that is not `ours`. */
	const nextOf = (page: Page<unknown>, ours = isMessages) => {
		const next = page["@odata.nextLink"] ?? "";
		return next.startsWith(GRAPH) && ours(next.slice(GRAPH.length)) ? next.slice(GRAPH.length) : "";
	};

	const folders = async (): Promise<ServerFolder[]> => {
		const known = new Map<string, ServerFolder["role"]>();
		await Promise.all(
			Object.entries(WELL_KNOWN).map(async ([role, name]) => {
				const found = await read<GraphFolder>(`/me/mailFolders/${name}?$select=id`).catch(absent);
				if (found !== undefined) known.set(found.id, role as ServerFolder["role"]);
			}),
		);
		const all: ServerFolder[] = [];
		const under = async (path: string, above: string): Promise<void> => {
			let next = `${path}?$top=100&$select=id,displayName,childFolderCount`;
			while (next !== "") {
				const page = await read<Page<GraphFolder>>(next);
				for (const { id, displayName = "", childFolderCount = 0 } of page.value ?? []) {
					if (all.length >= FOLDERS_MAX) return;
					const name = above + oneLine(displayName, 200);
					all.push({ id, name, role: known.get(id) ?? "" });
					if (childFolderCount > 0) await under(`${folderPath(id)}/childFolders`, `${name}/`);
				}
				next = nextOf(page, isFolders);
			}
		};
		await under("/me/mailFolders", "");
		return all;
	};

	/** What names folder `folder` in a path: a well-known name, or an id from its id or its path in words. */
	const folderId = async (folder: string): Promise<string> => {
		const role = roleNamed(folder);
		if (role !== "") return WELL_KNOWN[role];
		const wanted = folder.toLowerCase();
		const found = (await folders()).find(({ id, name }) => id === folder || name.toLowerCase() === wanted);
		if (found === undefined) throw new Error(`There is no folder ${JSON.stringify(folder.slice(0, 100))}`);
		return found.id;
	};

	const fetchMail = async (ref: string): Promise<FetchedMail | undefined> => {
		const path = messagePath(ref);
		const message = await read<GraphMessage>(`${path}?$select=id,receivedDateTime`).catch(absent);
		if (message === undefined) return undefined;
		const raw = await bytesOf(await ask(`${path}/$value`));
		if (raw === undefined) throw new Error("The message is over 25 MiB");
		return { raw, receivedAt: momentOf(message), ref };
	};

	return {
		test: async () => {
			await read(`/me/mailFolders/${encodeURIComponent(await folderId(settings.folder))}?$select=id`);
		},
		folders,
		fetchNew: async (cursor, on) => {
			const messages = `${folderPath(await folderId(settings.folder))}/messages`;
			const known = cursor?.validity.startsWith(CURSOR) ? cursor : undefined;
			const seen = new Set(known?.validity.split(" "));
			const found: GraphMessage[] = [];
			if (known === undefined) {
				const page = await read<Page<GraphMessage>>(
					`${messages}?${query({
						$select: "id,receivedDateTime",
						$orderby: "receivedDateTime desc",
						$top: String(FIRST_CHECK),
					})}`,
				);
				found.push(...(page.value ?? []).toReversed());
			} else {
				// From the last moment on, itself included: another message may have come in the same second.
				let path = `${messages}?${query({
					$select: "id,receivedDateTime",
					$filter: `receivedDateTime ge ${new Date(known.uid).toISOString()}`,
					$orderby: "receivedDateTime asc",
					$top: "100",
				})}`;
				while (path !== "" && found.length < CHECK_MAX) {
					const page = await read<Page<GraphMessage>>(path);
					found.push(...(page.value ?? []).filter(({ id }) => !seen.has(id)));
					path = nextOf(page);
				}
			}
			let last = known?.uid ?? 0;
			let ids = known === undefined ? [] : [...seen].slice(1);
			const result = await takeEach(found.slice(0, CHECK_MAX), {
				get: (message) =>
					ask(`${messagePath(PREFIX + message.id)}/$value`).then(bytesOf, (error) => {
						// Moved or deleted since it was listed.
						return absent(error) ?? null;
					}),
				keep: (message, raw) => on.keep({ raw, receivedAt: momentOf(message) ?? last, ref: PREFIX + message.id }),
				passed: async (message) => {
					const at = momentOf(message) ?? last;
					ids = at === last ? [...ids, message.id] : [message.id];
					last = at;
					await on.advanced({ validity: [CURSOR, ...ids].join(" "), uid: last });
				},
				signal,
			});
			// An empty folder is read too: what comes next is new.
			if (found.length === 0 && known === undefined) await on.advanced({ validity: CURSOR, uid: 0 });
			return result;
		},
		search: async (asked) => {
			if (asked.after !== undefined && !isMessages(asked.after)) throw new NotThere();
			let path =
				asked.after ??
				`${folderPath(await folderId(asked.folder ?? settings.folder))}/messages?${ROW}&${query(searchOf(asked))}`;
			const rows: FoundMail[] = [];
			for (let pages = 0; path !== "" && rows.length === 0 && pages < SEARCH_PAGES; pages += 1) {
				const page = await read<Page<GraphMessage>>(path);
				for (const message of page.value ?? []) {
					const row = rowOf(message);
					if (asked.unread !== undefined && row.unread !== asked.unread) continue;
					if (asked.flagged !== undefined && row.flagged !== asked.flagged) continue;
					rows.push(row);
				}
				path = nextOf(page);
			}
			return { rows, next: path };
		},
		fetch: fetchMail,
		flag: async (refs, { read: seen, flagged }) => {
			const json = {
				...(seen === undefined ? {} : { isRead: seen }),
				...(flagged === undefined ? {} : { flag: { flagStatus: flagged ? "flagged" : "notFlagged" } }),
			};
			for (const ref of refs) await ask(messagePath(ref), { method: "PATCH", json }).catch(notThere);
		},
		move: async (refs, folder, moved) => {
			const destinationId = await folderId(folder);
			for (const ref of refs) {
				const answer = await ask(`${messagePath(ref)}/move`, { method: "POST", json: { destinationId } }).catch(
					notThere,
				);
				moved(ref, PREFIX + ((await answer.json()) as GraphMessage).id);
			}
		},
		putDraft: async (raw) => {
			await ask("/me/messages", { method: "POST", mime: raw });
		},
	};
}

/** `undefined` for a message that is gone; any other failure thrown on. */
function absent(error: unknown): undefined {
	if (error instanceof GraphRefusal && error.status === 404) return undefined;
	throw error;
}

function notThere(error: unknown): never {
	absent(error);
	throw new NotThere();
}

function folderPath(folder: string): string {
	return `/me/mailFolders/${encodeURIComponent(folder)}`;
}

function messagePath(ref: string): string {
	if (!ref.startsWith(PREFIX)) throw new NotThere();
	return `/me/messages/${encodeURIComponent(ref.slice(PREFIX.length))}`;
}

/** Whether `path` reads a folder's messages and nothing else: a cursor comes back from a caller. */
function isMessages(path: string): boolean {
	return /^\/me\/mailFolders(\/[^/?#]+|\('[^/?#']+'\))\/messages\?[^#]*$/i.test(path);
}

/** Whether `path` lists folders and nothing else. */
function isFolders(path: string): boolean {
	return /^\/me\/mailFolders((\/[^/?#]+|\('[^/?#']+'\))\/childFolders)?\?[^#]*$/i.test(path);
}

function query(fields: Readonly<Record<string, string>>): string {
	return Object.entries(fields)
		.map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
		.join("&");
}

function momentOf({ receivedDateTime }: GraphMessage): number | undefined {
	const at = Date.parse(receivedDateTime ?? "");
	return Number.isFinite(at) ? at : undefined;
}

function rowOf(message: GraphMessage): FoundMail {
	const from = message.from?.emailAddress;
	return {
		ref: PREFIX + message.id,
		from: { name: oneLine(from?.name, 200), address: oneLine(from?.address, 320) },
		subject: oneLine(message.subject ?? "", 500),
		receivedAt: momentOf(message) ?? 0,
		unread: message.isRead === false,
		flagged: message.flag?.flagStatus === "flagged",
	};
}

/** `asked` as Graph's query: words by KQL, else a filter in the order its rows come. */
function searchOf({
	query: words,
	from,
	to,
	subject,
	since,
	before,
	unread,
	flagged,
	limit,
}: ServerSearch): Record<string, string> {
	const quoted = (text: string) => `"${text.replace(/["\\]/g, " ").trim()}"`;
	const terms = [
		...(words ?? "").split(/\s+/).map(quoted),
		...[["from", from] as const, ["to", to] as const, ["subject", subject] as const].map(
			([name, value]) => `${name}:${quoted(value ?? "")}`,
		),
	].filter((term) => !term.endsWith('""'));
	if (terms.length > 0) {
		if (since !== undefined) terms.push(`received>=${since}`);
		if (before !== undefined) terms.push(`received<${before}`);
		return { $search: `"${terms.join(" AND ").replace(/"/g, '\\"')}"`, $top: String(limit) };
	}
	// What orders the rows comes first in the filter: Graph asks for that.
	const filters = [
		`receivedDateTime ge ${since ?? "1900-01-01"}T00:00:00Z`,
		...(before === undefined ? [] : [`receivedDateTime lt ${before}T00:00:00Z`]),
		...(unread === undefined ? [] : [`isRead eq ${!unread}`]),
		...(flagged === undefined ? [] : [`flag/flagStatus ${flagged ? "eq" : "ne"} 'flagged'`]),
	];
	return { $filter: filters.join(" and "), $orderby: "receivedDateTime desc", $top: String(limit) };
}

/** `response`'s bytes; `undefined` past the largest message kept. */
async function bytesOf(response: Response): Promise<Uint8Array | undefined> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response.body ?? []) {
		size += chunk.length;
		if (size > MESSAGE_BYTES_MAX) return undefined;
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}
