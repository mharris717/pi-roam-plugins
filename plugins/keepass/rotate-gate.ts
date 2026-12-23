// The gate on the agents' `rotate`: each call waits for a person's yes to the entry and field it names. The request is
// raised from the call and kept in its task, so a call woken again (the answer, a reopened session) asks no second time.

import { agentTool, type Context, type RequestId } from "@earendil-works/pi-roam/v1";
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

const WHY = "The agent wants to replace a secret in a KeePass vault. The current value stays in the entry's history.";

const ASKED = keepassPlugin.id("asked");

/** What a call asked about: the request, the entry and field a person read in it, and the arguments it stood for. */
type Asked = { readonly request: RequestId; readonly input: RotateInput; readonly about: string };

/** The entry's path and the field for a person to read, whatever the agent named it by; else why there is none. */
async function named(args: Readonly<Record<string, unknown>>, context: Context): Promise<RotateInput | string> {
	try {
		const { vault, target, field } = args;
		if (typeof vault !== "string" || typeof target !== "string" || typeof field !== "string") {
			return "keepass: rotate needs `vault`, `target` and `field`";
		}
		const { entry } = await chord(
			async (ctx) => (await getThingWith(VaultKind, vault as VaultId, "write", ctx)).entry({ target }, ctx),
			context,
		);
		return { path: entry.path, field };
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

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
				const { status, result } = settled.value;
				const allowed =
					status === "resolved" &&
					typeof result === "object" &&
					result !== null &&
					"allow" in result &&
					result.allow === true;
				return allowed ? undefined : { block: "keepass: a person did not approve replacing the secret" };
			}
		}
		const input = asked?.input ?? (await named(call.arguments, context));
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
			return { block: "keepass: nobody approved replacing the secret" };
		}
		return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
	},
});
