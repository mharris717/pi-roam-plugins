// Microsoft's sign-in server and Graph as this plugin uses them, on this machine: one account, its folders and its
// messages in memory. Its addresses go to the plugin by its server's environment (`m365-sign-in.ts`).

import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";

export type MicrosoftMail = {
	id: string;
	folder: string;
	raw: Buffer;
	from: { name: string; address: string };
	subject: string;
	receivedAt: string;
	isRead: boolean;
	flagged: boolean;
};

/** What the stand-in holds; changed while it runs. */
export type MicrosoftWorld = {
	mails: MicrosoftMail[];
	readonly folders: { id: string; name: string; in: string }[];
	/** What the person does with the code: nothing yet, agree, or decline. */
	answer: "wait" | "agree" | "decline";
	/** The permissions a sign-in or a refresh gives. */
	scope: string;
	/** The access tokens that still work, and the refresh token. */
	readonly tokens: Set<string>;
	refresh: string;
	/** How sending ends, when not well. */
	sendStatus?: number;
	readonly sent: string[];
	readonly drafts: string[];
	readonly requests: { readonly method: string; readonly path: string; readonly body: string }[];
	/** The rows a page holds at most. */
	pageSize: number;
};

export function microsoftWorld(): MicrosoftWorld {
	return {
		mails: [],
		folders: [
			{ id: "f-inbox", name: "Inbox", in: "" },
			{ id: "f-drafts", name: "Drafts", in: "" },
			{ id: "f-sent", name: "Sent Items", in: "" },
			{ id: "f-clients", name: "Clients", in: "" },
			{ id: "f-acme", name: "Acme", in: "f-clients" },
		],
		answer: "wait",
		scope: "User.Read Mail.ReadWrite",
		tokens: new Set(),
		refresh: "",
		sent: [],
		drafts: [],
		requests: [],
		pageSize: 100,
	};
}

const KNOWN: Readonly<Record<string, string>> = { inbox: "f-inbox", drafts: "f-drafts", sentitems: "f-sent" };

/** Serves `world` on `port` (0: a free one); its address. */
export async function microsoft(world: MicrosoftWorld, port = 0) {
	let made = 0;
	const server = createServer((request, response) => {
		void answer(request, response).catch((error) => {
			response.writeHead(500).end(String(error));
		});
	});
	server.listen(port, "127.0.0.1");
	await once(server, "listening");
	const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

	const tokens = () => {
		made += 1;
		const access = `access-${made}`;
		world.tokens.add(access);
		world.refresh = `refresh-${made}`;
		return { access_token: access, refresh_token: world.refresh, expires_in: 3600, scope: world.scope };
	};

	async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
		const at = new URL(request.url ?? "/", url);
		const body = (await buffer(request)).toString("utf8");
		const path = decodeURIComponent(at.pathname);
		const method = request.method ?? "GET";
		world.requests.push({ method, path: path + decodeURIComponent(at.search), body });
		const json = (status: number, value: unknown) =>
			response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
		const refuse = (status: number, code: string) =>
			json(status, { error: { code, message: `${code} secret words` } });

		if (path.endsWith("/oauth2/v2.0/devicecode")) {
			return void json(200, {
				device_code: "device-1",
				user_code: "ABCD-EFGH",
				verification_uri: `${url}/device`,
				expires_in: 900,
				interval: 1,
			});
		}
		if (path.endsWith("/oauth2/v2.0/token")) {
			const fields = new URLSearchParams(body);
			if (fields.get("grant_type") === "refresh_token") {
				return void (fields.get("refresh_token") === world.refresh
					? json(200, tokens())
					: json(400, { error: "invalid_grant", error_description: "AADSTS70008: expired" }));
			}
			if (world.answer === "agree") return void json(200, tokens());
			return void json(400, {
				error: world.answer === "wait" ? "authorization_pending" : "authorization_declined",
			});
		}

		const graph = path.replace(/^\/v1\.0/, "");
		if (!world.tokens.has((request.headers.authorization ?? "").replace("Bearer ", ""))) {
			return void refuse(401, "InvalidAuthenticationToken");
		}
		if (graph === "/me")
			return void json(200, { mail: "ada@contoso.example", userPrincipalName: "ada@contoso.example" });
		if (graph === "/me/sendMail") {
			if (world.sendStatus !== undefined) return void refuse(world.sendStatus, "ErrorSendAsDenied");
			world.sent.push(Buffer.from(body, "base64").toString("utf8"));
			return void response.writeHead(202).end();
		}
		if (graph === "/me/messages" && method === "POST") {
			world.drafts.push(Buffer.from(body, "base64").toString("utf8"));
			return void json(201, { id: "draft" });
		}

		const folderOf = (name: string) => world.folders.find(({ id }) => id === (KNOWN[name] ?? name));
		const shown = ({ id, name }: (typeof world.folders)[number]) => ({
			id,
			displayName: name,
			childFolderCount: world.folders.filter((one) => one.in === id).length,
		});
		const [, named, under] = /^\/me\/mailFolders(?:\/([^/]+))?(?:\/(childFolders|messages))?$/.exec(graph) ?? [];
		if (graph.startsWith("/me/mailFolders")) {
			const folder = named === undefined ? undefined : folderOf(named);
			if (named !== undefined && folder === undefined) return void refuse(404, "ErrorItemNotFound");
			if (folder !== undefined && under === undefined) return void json(200, shown(folder));
			if (under !== "messages") {
				const all = world.folders.filter((one) => one.in === (folder?.id ?? "")).map(shown);
				const skip = Number(at.searchParams.get("$skip") ?? 0);
				const next = new URL(at);
				next.searchParams.set("$skip", String(skip + world.pageSize));
				return void json(200, {
					value: all.slice(skip, skip + world.pageSize),
					...(all.length > skip + world.pageSize ? { "@odata.nextLink": next.href } : {}),
				});
			}
			const { rows, next } = listed(world, folder!.id, at);
			return void json(200, {
				value: rows.map((mail) => ({
					id: mail.id,
					subject: mail.subject,
					from: { emailAddress: mail.from },
					receivedDateTime: mail.receivedAt,
					isRead: mail.isRead,
					flag: { flagStatus: mail.flagged ? "flagged" : "notFlagged" },
				})),
				...(next === undefined ? {} : { "@odata.nextLink": next }),
			});
		}
		const [, id, action] = /^\/me\/messages\/([^/]+)(?:\/(move|\$value))?$/.exec(graph) ?? [];
		const mail = world.mails.find((one) => one.id === id);
		if (mail === undefined) return void refuse(404, "ErrorItemNotFound");
		if (action === "$value") return void response.writeHead(200, { "Content-Type": "text/plain" }).end(mail.raw);
		if (action === "move") {
			const target = folderOf((JSON.parse(body) as { destinationId: string }).destinationId);
			if (target === undefined) return void refuse(404, "ErrorItemNotFound");
			mail.folder = target.id;
		}
		if (method === "PATCH") {
			const change = JSON.parse(body) as { isRead?: boolean; flag?: { flagStatus: string } };
			mail.isRead = change.isRead ?? mail.isRead;
			if (change.flag !== undefined) mail.flagged = change.flag.flagStatus === "flagged";
		}
		json(200, { id: mail.id, receivedDateTime: mail.receivedAt });
	}

	return {
		url,
		close: async () => {
			server.closeAllConnections();
			server.close();
			await once(server, "close");
		},
	};
}

/** The messages a request lists: its `$filter` on dates, read and flagged, or the words of its `$search`. */
function listed(world: MicrosoftWorld, folder: string, at: URL) {
	const filter = at.searchParams.get("$filter") ?? "";
	const words = (at.searchParams.get("$search") ?? "").replaceAll('\\"', "").replace(/^"|"$/g, "");
	const ge = /receivedDateTime ge (\S+)/.exec(filter)?.[1];
	const lt = /receivedDateTime lt (\S+)/.exec(filter)?.[1];
	const isRead = /isRead eq (\w+)/.exec(filter)?.[1];
	const flagged = /flagStatus (eq|ne) 'flagged'/.exec(filter)?.[1];
	const rows = world.mails
		.filter((mail) => mail.folder === folder)
		.filter((mail) => ge === undefined || Date.parse(mail.receivedAt) >= Date.parse(ge))
		.filter((mail) => lt === undefined || Date.parse(mail.receivedAt) < Date.parse(lt))
		.filter((mail) => isRead === undefined || String(mail.isRead) === isRead)
		.filter((mail) => flagged === undefined || mail.flagged === (flagged === "eq"))
		.filter((mail) =>
			words
				.split(" AND ")
				.filter((word) => word !== "" && !word.startsWith("received"))
				.every((word) => {
					const [field, value] = word.includes(":") ? word.split(":") : ["", word];
					const text =
						field === "from"
							? `${mail.from.name} ${mail.from.address}`
							: field === "subject"
								? mail.subject
								: mail.raw.toString("utf8");
					return text.toLowerCase().includes(value!.toLowerCase());
				}),
		)
		.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
	if (!(at.searchParams.get("$orderby") ?? "desc").endsWith("asc")) rows.reverse();
	const skip = Number(at.searchParams.get("$skip") ?? 0);
	const size = Math.min(world.pageSize, Number(at.searchParams.get("$top") ?? 10));
	const next = new URL(at);
	next.searchParams.set("$skip", String(skip + size));
	return { rows: rows.slice(skip, skip + size), next: rows.length > skip + size ? next.href : undefined };
}
