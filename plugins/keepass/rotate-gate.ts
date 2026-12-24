// The gate on the agents' `rotate`: each call waits for the yes of a person who may replace it
// themselves. The request is
// raised from the call and kept in its task, so a call woken again (the answer, a reopened session) asks no second time.

import { agentTool, type Context, type Ctx, type PiRoamPrincipal, type RequestId } from "@earendil-works/pi-roam/v1";
import {
	chord,
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
import { RotateApproval, type RotateInput, type VaultId, VaultKind } from "./contract.ts";
import { keepassPlugin } from "./plugin.ts";

export const ROTATE_TOOL = agentTool(VaultKind.name, "rotate");

const WHY = "The agent wants to replace a password in a KeePass vault. The current one stays in the entry's history.";

const NOT_APPROVED = "keepass: nobody who may replace it themselves approved replacing the password";

const ASKED = keepassPlugin.id("asked");

/** What a call asked about: the request, what a person read in it, and the arguments it stood for. */
type Asked = { readonly request: RequestId; readonly input: RotateInput; readonly about: string };

/** Runs `use` on the vault a call names, its failure in words. */
async function onVault<T>(
	args: Readonly<Record<string, unknown>>,
	use: (vault: Writable, target: string, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	context: Context,
): Promise<T | string> {
	const { vault, target } = args;
	if (typeof vault !== "string" || typeof target !== "string") return "keepass: rotate needs `vault` and `target`";
	try {
		return await chord(
			async (ctx) => use(await getThingWith(VaultKind, vault as VaultId, "write", ctx), target, ctx),
			context,
		);
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}
type Writable = Awaited<ReturnType<typeof getThingWith<typeof VaultKind, "write">>>;

/** What to ask a person, whatever the agent named the entry by; else why there is nothing to ask. */
const question = (args: Readonly<Record<string, unknown>>, context: Context) =>
	onVault(
		args,
		async (vault, target, ctx): Promise<RotateInput | string> => {
			const { entry, rotatable } = await vault.entry({ target }, ctx);
			if (!rotatable) return "keepass: the entry has no password that can be replaced here";
			return { vault: vault.name.value, path: entry.path };
		},
		context,
	);

export const rotateGate = hook(ToolTask, {
	beforeTool: async (call, api, context) => {
		if (call.name !== ROTATE_TOOL) return undefined;
		const about = JSON.stringify(call.arguments);
		const asked = await api.memo<Asked>(ASKED, context);
		if (asked !== undefined && asked.about !== about) {
			return { block: "keepass: the call changed after a person was asked about it" };
		}
		if (asked !== undefined) {
			const settled = await api.readSignal(RequestSettled, asked.request, context);
			if (settled?.kind === "value") {
				if (settled.value.status !== "resolved") return { block: NOT_APPROVED };
				// The server reads who answered: someone may take part in the session but not write the vault.
				const { request } = asked;
				const approved = await onVault(
					call.arguments,
					(vault, _, ctx) => vault.approved({ request }, ctx),
					context,
				);
				if (approved === true) return undefined;
				return { block: approved === false ? NOT_APPROVED : approved };
			}
		}
		const input = asked?.input ?? (await question(call.arguments, context));
		if (typeof input === "string") return { block: input };
		const invocation = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
		// The same call raises the same request again: its status, should its settlement have been missed.
		const receipt = await raiseAsAgents(
			RotateApproval,
			{ input, why: WHY },
			withRequestInvocation(invocation, context),
		);
		if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, input, about }, context);
		if (receipt.status !== "open" && receipt.status !== "resolved") {
			return { block: NOT_APPROVED };
		}
		return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
	},
});
