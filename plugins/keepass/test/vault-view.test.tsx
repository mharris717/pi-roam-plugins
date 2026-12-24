// The vault's page parts on page stand-ins: connecting, its state and folders, searching (only the latest search's
// answer shows), an open entry with its live code and secrets, writing, and Settings, each as the reader's ticks allow.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, PluginError } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { type ReactNode, useState } from "react";
import { type EntrySummary, messages, type SearchResult, VaultKind } from "../contract.ts";
import { KeepassIcon } from "../icon.tsx";
import { VaultRoute } from "../vault-route.ts";
import { SETTINGS_READ, VaultSettings } from "../vault-settings.tsx";
import { VAULT_READ, VaultScreen } from "../vault-view.tsx";
import keepassWeb from "../web.tsx";

const pi = ids.workspace("pi");
const vault = ids.thing("v1", VaultKind);
const ALL = ["read", "use", "write", "configure"];

const GITHUB: EntrySummary = {
	uuid: "e1",
	path: "logins/github.com",
	title: "GitHub",
	kind: "login",
	username: "octocat",
	url: "https://github.com",
	tags: [],
	hasPassword: true,
	hasCode: true,
	hasNotes: false,
	expiresAt: "",
	expired: false,
};

const SOURCE = { kind: "http", url: "http://127.0.0.1:1/mcp", webUrl: "http://127.0.0.1:1/" } as const;
const FOLDERS_FOUND = [
	{ name: "logins", entries: 1 },
	{ name: "tokens", entries: 0 },
];

/** What the page asked to write. */
const writes: object[] = [];

let page: PageStandIns | undefined;
afterEach(() => page?.close(context));

/** The view in Pi for a reader with `ticks`; `search` answers a query. */
async function opened({
	ticks = ALL,
	connected = true,
	readOnly = false,
	rotatable = true,
	Shown = View,
	search = async () => ({ entries: [GITHUB], more: false }),
}: {
	readonly ticks?: string[];
	readonly connected?: boolean;
	readonly readOnly?: boolean;
	readonly rotatable?: boolean;
	readonly Shown?: () => ReactNode;
	readonly search?: (query: string, path?: string) => Promise<SearchResult>;
} = {}): Promise<PageStandIns> {
	const connection = standInValue({ source: SOURCE, connected });
	const overview = { name: "Lab", version: "4.1", entries: 1, codes: 1, expired: 0, readOnly, folders: FOLDERS_FOUND };
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [{ thing: vault, kind: VaultKind.name, name: "Lab", ticks }],
			},
			facets: [{ name: "rcarmo.keepass", facet: keepassWeb }],
			serve: [
				standIn(VaultKind, ({ self }) => ({
					connection: () => connection.watch(self),
					search: ({ query, path }) => search(query, path),
					entry: async () => ({
						entry: GITHUB,
						fields: ["API token"],
						rotatable,
						attachments: [],
						modifiedAt: "",
					}),
					inspectKey: async () => {
						throw new Error("not asked for");
					},
					code: async () => ({ code: "123456", period: 30, remainingSeconds: 20, issuer: "", account: "" }),
					secret: async ({ field }) => ({ field, value: `value of ${field}` }),
					connect: async ({ password }) => {
						if (password !== "right") {
							throw new PluginError("rcarmo.keepass.wrong-password", "wrong", {
								message: messages.message("wrongPassword"),
							});
						}
						connection.set({ source: SOURCE, connected: true });
						return overview;
					},
					overview: async () => overview,
					health: async () => "answering" as const,
					audit: async () => ({
						checked: 3,
						entries: [{ uuid: "e1", path: "logins/github.com", issues: ["reused", "weak"] }],
						more: false,
					}),
					help: async () => "",
					guide: async () => "",
					create: async (args) => {
						writes.push(args);
						return { uuid: "e1", path: args.path, warnings: [] };
					},
					createKey: async () => {
						throw new Error("not asked for");
					},
					approved: async () => false,
					rotate: async (args) => {
						writes.push(args);
						return { uuid: "e1", path: GITHUB.path, warnings: [] };
					},
					disconnect: async () => null,
				})),
			],
		},
		context,
	);
	writes.length = 0;
	page.render(<Shown />);
	return page;
}

/** The view, held and routed as its host does. */
function View() {
	const hold = useThing(VaultKind, pi, vault, VAULT_READ);
	const [value, go] = useState<string>();
	return hold.kind === "ready" ? (
		<VaultScreen held={hold.held} route={{ value, inner: [], go, replace: go }} thing={vault} workspace={pi} />
	) : null;
}

/** The Settings part, held as its host does. */
function Settings() {
	const hold = useThing(VaultKind, pi, vault, SETTINGS_READ);
	return hold.kind === "ready" ? (
		<VaultSettings
			kept={null}
			held={hold.held}
			readOnly={false}
			route={{ value: undefined, inner: [], go() {}, replace() {} }}
			thing={vault}
			workspace={pi}
		/>
	) : null;
}

const find = <E extends Element = HTMLElement>(selector: string) => document.querySelector<E>(selector);

describe("the address", () => {
	it("holds the open entry, and nothing on the list", () => {
		assert.deepEqual(VaultRoute.parse([]), { value: undefined, inner: [] });
		assert.deepEqual(VaultRoute.parse(["e1"]), { value: "e1", inner: [] });
		assert.equal(VaultRoute.parse(["e1", "x"]), undefined);
		assert.deepEqual(VaultRoute.format("e1"), ["e1"]);
		assert.deepEqual(VaultRoute.format(undefined), []);
	});
});

describe("a vault with no connection", () => {
	it("says why it didn't open, and lists the entries once it does", async () => {
		const on = await opened({ connected: false });
		await waitFor(() => assert.ok(find("[data-keepass-connect]")));
		await on.user.type(find("[data-keepass-password]")!, "wrong{Enter}");
		await on.screen.findByText("The server refused the master password.");
		await on.user.clear(find("[data-keepass-password]")!);
		await on.user.type(find("[data-keepass-password]")!, "right{Enter}");
		await waitFor(() => assert.ok(find('[data-keepass-entry="logins/github.com"]')));
	});

	it("gives a reader no form", async () => {
		const on = await opened({ connected: false, ticks: ["read"] });
		await on.screen.findByText(/has to connect it/);
		assert.equal(find("[data-keepass-connect]"), null);
	});
});

describe("the list's head", () => {
	it("shows the vault's state, its web link, and narrows to a folder", async () => {
		const paths: (string | undefined)[] = [];
		const on = await opened({
			search: async (_query, path) => {
				paths.push(path);
				return { entries: [GITHUB], more: false };
			},
		});
		await on.screen.findByText("Server answering");
		await on.screen.findByText(/^Lab/);
		assert.equal(find<HTMLAnchorElement>("[data-keepass-web]")!.href, SOURCE.webUrl);
		assert.equal(find<HTMLButtonElement>('[data-keepass-folder="tokens"]')!.disabled, true);
		await on.user.click(find('[data-keepass-folder="logins"]')!);
		await waitFor(() => assert.equal(paths.at(-1), "logins"));
		await on.user.click(find('[data-keepass-folder="logins"]')!);
		await waitFor(() => assert.equal(paths.at(-1), undefined));
	});
});

describe("the password check", () => {
	it("lists what needs attention and opens it", async () => {
		const on = await opened();
		await waitFor(() => assert.ok(find("[data-keepass-audit-open]")));
		await on.user.click(find("[data-keepass-audit-open]")!);
		await on.screen.findByText("Checked 3 entries. 1 that need attention, the worst first:");
		await on.screen.findByText("Reused");
		await on.user.click(find("[data-keepass-issue]")!);
		await waitFor(() => assert.ok(find("[data-keepass-facts]")));
	});

	it("isn't offered to a reader", async () => {
		const on = await opened({ ticks: ["read"] });
		await on.screen.findByText("Server answering");
		assert.equal(find("[data-keepass-audit-open]"), null);
	});
});

describe("writing", () => {
	it("offers to replace the password alone, and nothing on a key's entry", async () => {
		const on = await opened({ rotatable: false });
		await waitFor(() => assert.ok(find("[data-keepass-entry]")));
		await on.user.click(find("[data-keepass-entry]")!);
		await on.screen.findByRole("button", { name: "Reveal: API token" });
		assert.equal(on.screen.queryByRole("button", { name: /Replace/ }), null);
	});

	it("creates an entry with a generated secret and opens it", async () => {
		const on = await opened();
		await waitFor(() => assert.ok(find("[data-keepass-add]")));
		await on.user.click(find("[data-keepass-add]")!);
		await on.user.type(find("[data-keepass-new-path]")!, "logins/example.com/me{Enter}");
		await waitFor(() => assert.ok(find("[data-keepass-facts]")));
		assert.deepEqual(writes, [
			{ path: "logins/example.com/me", kind: "login", generator: { kind: "password", length: 24 } },
		]);
	});

	it("replaces a password only after a second click", async () => {
		const on = await opened();
		await waitFor(() => assert.ok(find("[data-keepass-entry]")));
		await on.user.click(find("[data-keepass-entry]")!);
		await on.user.click(await on.screen.findByRole("button", { name: "Replace: Password" }));
		assert.equal(on.screen.queryByRole("button", { name: "Replace: API token" }), null);
		assert.deepEqual(writes, []);
		await on.user.click(await on.screen.findByRole("button", { name: "Replace" }));
		await waitFor(() => assert.ok(find('[data-keepass-rotated="Password"]')));
		assert.deepEqual(writes, [{ target: "e1", generator: { kind: "password", length: 24 } }]);
	});

	it("offers neither on a read-only vault", async () => {
		const on = await opened({ readOnly: true });
		await waitFor(() => assert.ok(on.screen.getByText("Read-only") && find("[data-keepass-entry]")));
		assert.equal(find("[data-keepass-add]"), null);
		await on.user.click(find("[data-keepass-entry]")!);
		await on.screen.findByRole("button", { name: "Reveal: Password" });
		assert.equal(on.screen.queryByRole("button", { name: /Replace/ }), null);
	});
});

describe("Settings", () => {
	it("gives an Admin the connection's controls", async () => {
		await opened({ Shown: Settings });
		await waitFor(() => assert.ok(find("[data-keepass-disconnect]")));
	});

	it("gives an Editor the source alone", async () => {
		const on = await opened({ Shown: Settings, ticks: ["read", "use", "write"] });
		await on.screen.findByText(SOURCE.url);
		assert.equal(find("[data-keepass-disconnect]"), null);
	});
});

describe("the icon", () => {
	it("draws at the size asked for, hidden from screen readers", async () => {
		await opened({ Shown: () => <KeepassIcon size={20} /> });
		await waitFor(() => assert.ok(find("[data-keepass-icon]")));
		const svg = find("[data-keepass-icon]")!;
		assert.equal(svg.getAttribute("width"), "20");
		assert.equal(svg.getAttribute("aria-hidden"), "true");
	});
});

describe("searching", () => {
	it("shows the latest search's answer when an earlier one comes in after it", async () => {
		const slow = Promise.withResolvers<SearchResult>();
		const asked: string[] = [];
		const on = await opened({
			search: async (query) => {
				asked.push(query);
				return query === "" ? slow.promise : { entries: [{ ...GITHUB, uuid: "e2", path: "latest" }], more: false };
			},
		});
		await waitFor(() => assert.deepEqual(asked, [""]));
		await on.user.type(find("[data-keepass] input")!, "git");
		await waitFor(() => assert.ok(find('[data-keepass-entry="latest"]')));
		assert.deepEqual(asked, ["", "git"], "one search for a word typed at once");
		slow.resolve({ entries: [GITHUB], more: false });
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(find('[data-keepass-entry="latest"]'));
	});
});

describe("an open entry", () => {
	const open = async (on: PageStandIns) => {
		await waitFor(() => assert.ok(find("[data-keepass-entry]")));
		await on.user.click(find("[data-keepass-entry]")!);
		await waitFor(() => assert.ok(find("[data-keepass-secrets]")));
	};

	it("shows the live code, and a secret only while revealed", async () => {
		const on = await opened();
		await open(on);
		await waitFor(() => assert.equal(find("[data-keepass-code]")?.dataset.keepassCode, "123456"));
		assert.equal(on.screen.queryByText("value of Password"), null);
		await on.user.click(on.screen.getByRole("button", { name: "Reveal: Password" }));
		await on.screen.findByText("value of Password");
		await on.user.click(on.screen.getByRole("button", { name: "Hide: Password" }));
		assert.equal(on.screen.queryByText("value of Password"), null);
		await on.user.click(find("[data-keepass-back]")!);
		await waitFor(() => assert.ok(find("[data-keepass-entries]")));
	});

	it("gives a reader neither the code nor a reveal", async () => {
		const on = await opened({ ticks: ["read"] });
		await open(on);
		assert.equal(find("[data-keepass-code]"), null);
		assert.equal(on.screen.queryByRole("button", { name: /Reveal/ }), null);
	});
});
