// The vault's page parts on page stand-ins: connecting, searching (only the latest search's answer shows), opening an
// entry with its live code, and revealing a secret, each as the reader's ticks allow.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, PluginError } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import { type EntrySummary, messages, type SearchResult, VaultKind } from "../contract.ts";
import { VaultRoute } from "../vault-route.ts";
import { VAULT_READ, VaultScreen } from "../vault-view.tsx";
import keepassWeb from "../web.tsx";

const pi = ids.workspace("pi");
const vault = ids.thing("v1", VaultKind);
const ALL = ["read", "codes", "reveal", "edit"];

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

let page: PageStandIns | undefined;
afterEach(() => page?.close(context));

/** The view in Pi for a reader with `ticks`; `search` answers a query. */
async function opened({
	ticks = ALL,
	connected = true,
	search = async () => ({ entries: [GITHUB], more: false }),
}: {
	readonly ticks?: string[];
	readonly connected?: boolean;
	readonly search?: (query: string) => Promise<SearchResult>;
} = {}): Promise<PageStandIns> {
	const connection = standInValue({ url: connected ? "http://127.0.0.1:1/mcp" : "", connected });
	const overview = { name: "Lab", version: "4.1", entries: 1, codes: 1, expired: 0, readOnly: true };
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
					search: ({ query }) => search(query),
					entry: async () => ({ entry: GITHUB, fields: ["API token"], attachments: [], modifiedAt: "" }),
					inspectKey: async () => {
						throw new Error("not asked for");
					},
					code: async () => ({ code: "123456", period: 30, remainingSeconds: 20, issuer: "", account: "" }),
					secret: async ({ field }) => ({ field, value: `value of ${field}` }),
					connect: async ({ url, password }) => {
						if (password !== "right") {
							throw new PluginError("rcarmo.keepass.wrong-password", "wrong", {
								message: messages.message("wrongPassword"),
							});
						}
						connection.set({ url, connected: true });
						return overview;
					},
					check: async () => overview,
					disconnect: async () => null,
				})),
			],
		},
		context,
	);
	page.render(<View />);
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
	it("says why it didn't open, keeps the address, and lists the entries once it does", async () => {
		const on = await opened({ connected: false });
		await waitFor(() => assert.ok(find("[data-keepass-connect]")));
		await on.user.type(find("[data-keepass-url]")!, "http://127.0.0.1:2/mcp");
		await on.user.type(find("[data-keepass-password]")!, "wrong{Enter}");
		await on.screen.findByText("The server refused the master password.");
		assert.equal(find<HTMLInputElement>("[data-keepass-url]")!.value, "http://127.0.0.1:2/mcp");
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
