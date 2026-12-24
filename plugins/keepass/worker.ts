// Worker facet for `rcarmo.keepass`: a session's agent tools over the vaults it can reach. Each opens its vault for
// the call with the tick it needs, so a role taken back refuses the next call.

import { agentTool, bool, defineFacet, obj, opt, str, Workspace } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	Audit,
	CREATE_ARGS,
	EntryDetail,
	EntryTarget,
	GuideTopic,
	KeyDetails,
	OneTimeCode,
	Revealed,
	ROTATE_ARGS,
	SEARCH_LIMIT,
	SearchResult,
	VaultId,
	VaultKind,
	Written,
} from "./contract.ts";
import { rotateGate } from "./rotate-gate.ts";

const VAULT_FROM = `\`vault\` from ${agentTool(Workspace.name, "things")}`;
const TARGET_FROM = `\`target\` is an entry's \`uuid\` or \`path\` from ${agentTool(VaultKind.name, "search")}`;

/** How to use the tools, read on demand. */
const INSTRUCTIONS = `Find an entry with search, then ask for only what the task needs: code for a TOTP code, inspect_key for a public
key, reveal for one field. Never repeat a secret in a message, a file or a command line that is logged.

Paths are folders and a title: logins/<domain>/<account>, tokens/<provider>/<env>/<purpose>,
infra/<provider>/<env>/<service>, keys/<ssh|tls|gpg|age>/<host>/<identity>, agents/<agent>/<env>/<credential>,
notes/<category>/<topic>. Before you create entries in a vault, read its guide on "namespacing" and the one for
the kind of credential; help plans a longer job. The guides name keepass-mcp's own tools and fields: here mcp.scopes is
create's scopes and mcp.rotation_days its rotationDays, and what no tool here does, a person does in KeePass.

Secrets are generated on the server: never make one up. rotate waits for a person to approve it, and the value before
stays in the entry's history. No tool answers a TOTP seed or a private key: use code and inspect_key.`;

export default defineFacet((_host, self) => {
	thingTools(self, VaultKind, {
		description: "KeePass vaults: find entries, get codes and secrets, inspect keys, create and rotate credentials.",
		instructions: INSTRUCTIONS,
		tools: () => [search, entry, code, inspectKey, reveal, audit, create, createKey, rotate, help, guide],
		hooks: [rotateGate],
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
		`Gets an entry's live one-time code (TOTP) (${VAULT_FROM}; ${TARGET_FROM}) and the seconds it stays valid. Get it right ` +
		"before using it. The seed is never answered.",
	parameters: obj({ vault: VaultId, target: EntryTarget }),
	structuredOutputSchema: OneTimeCode,
	replay: "safe",
	execute: async ({ vault, target }, _api, context) =>
		answered(
			await chord(async (ctx) => (await getThingWith(VaultKind, vault, "use", ctx)).code({ target }, ctx), context),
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
		"custom field's name, never a TOTP seed or a private key. The value stays in this conversation: reveal only what the task needs, and don't repeat it.",
	parameters: obj({ vault: VaultId, target: EntryTarget, field: str({ min: 1, max: 256 }) }),
	structuredOutputSchema: Revealed,
	replay: "safe",
	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(async (ctx) => (await getThingWith(VaultKind, vault, "use", ctx)).secret(args, ctx), context),
		),
});

const audit = defineTool({
	name: "audit",
	description:
		`Checks a vault (${VAULT_FROM}) for reused, weak (under 14 characters), expired, expiring, overdue and ` +
		"unprotected secrets. Answers which entries, the worst first, never a secret.",
	parameters: obj({ vault: VaultId }),
	structuredOutputSchema: Audit,
	replay: "safe",
	execute: async ({ vault }, _api, context) =>
		answered(await chord(async (ctx) => (await getThingWith(VaultKind, vault, "use", ctx)).audit(ctx), context)),
});

const create = defineTool({
	name: "create",
	description: `Creates an entry with a secret generated on the server (${VAULT_FROM}) and answers where it is, never the secret. Refused where an entry exists. \`warnings\` name what the entry still lacks.`,
	parameters: obj({ vault: VaultId, ...CREATE_ARGS }),
	structuredOutputSchema: Written,

	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(async (ctx) => (await getThingWith(VaultKind, vault, "write", ctx)).create(args, ctx), context),
		),
});

const createKey = defineTool({
	name: "create-key",
	description: `Creates an Ed25519 SSH key pair in a new entry, such as keys/ssh/<host>/<identity> (${VAULT_FROM}), and answers its public key. \`comment\` is the key's comment.`,
	parameters: obj({ vault: VaultId, path: str({ min: 1, max: 1024 }), comment: opt(str({ max: 256 })) }),
	structuredOutputSchema: KeyDetails,

	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(async (ctx) => (await getThingWith(VaultKind, vault, "write", ctx)).createKey(args, ctx), context),
		),
});

const rotate = defineTool({
	name: "rotate",
	description: `Replaces an entry's password with a generated one (${VAULT_FROM}; ${TARGET_FROM}). Waits for a person who may do so themselves to approve it. The one before stays in the entry's history; the new one is never answered.`,
	parameters: obj({ vault: VaultId, ...ROTATE_ARGS }),
	structuredOutputSchema: Written,

	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(async (ctx) => (await getThingWith(VaultKind, vault, "write", ctx)).rotate(args, ctx), context),
		),
});

const help = defineTool({
	name: "help",
	description: `Plans a vault job (${VAULT_FROM}): \`goal\` in a few words, such as "store a deploy token". Answers the steps, each with the tool of this namespace to call.`,
	parameters: obj({ vault: VaultId, goal: str({ max: 500 }) }),
	structuredOutputSchema: obj({ plan: str() }),
	replay: "safe",
	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(
				async (ctx) => ({ plan: await (await getThingWith(VaultKind, vault, "read", ctx)).help(args, ctx) }),
				context,
			),
		),
});

const guide = defineTool({
	name: "guide",
	description: `Reads one of the vault's guides to naming entries, writing notes and storing each kind of credential (${VAULT_FROM}), as Markdown.`,
	parameters: obj({ vault: VaultId, topic: GuideTopic }),
	structuredOutputSchema: obj({ guide: str() }),
	replay: "safe",
	execute: async ({ vault, ...args }, _api, context) =>
		answered(
			await chord(
				async (ctx) => ({ guide: await (await getThingWith(VaultKind, vault, "read", ctx)).guide(args, ctx) }),
				context,
			),
		),
});
