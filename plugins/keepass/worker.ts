// Worker facet for `rcarmo.keepass`: a session's agent tools over the vaults it can reach. Each opens its vault for
// the call with the tick it needs, so a role taken back refuses the next call.

import { agentTool, bool, defineFacet, obj, opt, str, Workspace } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	EntryDetail,
	EntryTarget,
	KeyDetails,
	OneTimeCode,
	Revealed,
	SEARCH_LIMIT,
	SearchResult,
	VaultId,
	VaultKind,
} from "./contract.ts";

const VAULT_FROM = `\`vault\` from ${agentTool(Workspace.name, "things")}`;
const TARGET_FROM = `\`target\` is an entry's \`uuid\` or \`path\` from ${agentTool(VaultKind.name, "search")}`;

export default defineFacet((_host, self) => {
	thingTools(self, VaultKind, {
		description: "KeePass vaults: find entries, get live TOTP codes, inspect SSH and TLS keys.",
		tools: () => [search, entry, code, inspectKey, reveal],
	});
});

const search = defineTool({
	name: "search",
	description:
		`Finds entries in a KeePass vault (${VAULT_FROM}) by title, path, user name, address or tag; an empty ` +
		`\`query\` lists them. At most ${SEARCH_LIMIT}; \`more\` says there were others. Never answers secret values.`,
	parameters: obj({
		vault: VaultId,
		query: str({ max: 500 }),
		path: opt(str({ max: 1024 })),
		hasCode: opt(bool()),
	}),
	structuredOutputSchema: SearchResult,
	replay: "safe",
	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(async (ctx) => (await getThingWith(VaultKind, vault, "read", ctx)).search(args, ctx), context),
		),
});

const entry = defineTool({
	name: "entry",
	description:
		`Reads one entry (${VAULT_FROM}; ${TARGET_FROM}): its user name, address, tags and expiry, and the names of its ` +
		"custom fields and attachments. Values of notes and fields are left out.",
	parameters: obj({ vault: VaultId, target: EntryTarget }),
	structuredOutputSchema: EntryDetail,
	replay: "safe",
	execute: async ({ vault, target }, _api, context) =>
		answered(
			await chord(
				async (ctx) => (await getThingWith(VaultKind, vault, "read", ctx)).entry({ target }, ctx),
				context,
			),
		),
});

const code = defineTool({
	name: "code",
	description:
		`Gets an entry's live TOTP code (${VAULT_FROM}; ${TARGET_FROM}) and the seconds it stays valid. Get it right ` +
		"before using it. The seed is never answered.",
	parameters: obj({ vault: VaultId, target: EntryTarget }),
	structuredOutputSchema: OneTimeCode,
	replay: "safe",
	execute: async ({ vault, target }, _api, context) =>
		answered(
			await chord(
				async (ctx) => (await getThingWith(VaultKind, vault, "codes", ctx)).code({ target }, ctx),
				context,
			),
		),
});

const inspectKey = defineTool({
	name: "inspect-key",
	description:
		`Reads what is public about an entry's SSH or TLS key (${VAULT_FROM}; ${TARGET_FROM}): algorithm, SHA256 ` +
		"fingerprint, public key and certificate dates. Never answers the private key.",
	parameters: obj({ vault: VaultId, target: EntryTarget }),
	structuredOutputSchema: KeyDetails,
	replay: "safe",
	execute: async ({ vault, target }, _api, context) =>
		answered(
			await chord(
				async (ctx) => (await getThingWith(VaultKind, vault, "read", ctx)).inspectKey({ target }, ctx),
				context,
			),
		),
});

const reveal = defineTool({
	name: "reveal",
	description:
		`Answers one secret value in plain text (${VAULT_FROM}; ${TARGET_FROM}): \`field\` is Password, Notes or a ` +
		"custom field's name. Needs Admin on the vault, which a person gives in Share. The value stays in this " +
		"conversation: reveal only what the task needs, and don't repeat it.",
	parameters: obj({ vault: VaultId, target: EntryTarget, field: str({ min: 1, max: 256 }) }),
	structuredOutputSchema: Revealed,
	replay: "safe",
	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(async (ctx) => (await getThingWith(VaultKind, vault, "reveal", ctx)).secret(args, ctx), context),
		),
});
