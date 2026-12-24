// An agent's change in words, for the person who is asked: what would happen and where, what it risks, and every
// argument as it would be sent, so nothing reaches Proxmox that they couldn't read.
import type { ChangeQuestion } from "./contract.ts";
import { type Fields, workflowOf } from "./workflows.ts";

/** What the workflow does with these fields, as an order, and its risk. */
function asked(name: string, fields: Fields): { readonly order: string; readonly risk: string } {
	const { asked, order = name, risk = "" } = workflowOf(name);
	return asked?.(fields) ?? { order, risk };
}

/** What would happen, in one sentence. */
export function headline({ act, guest, clusterName }: Omit<ChangeQuestion, "cluster">): string {
	if (act.kind === "request") return `Send ${act.method} ${act.path} to ${clusterName}`;
	const { order } = asked(act.workflow, act.fields);
	if (guest !== null) {
		const type = guest.type === "qemu" ? "virtual machine" : "container";
		return `${order} ${order.endsWith("snapshot") ? "of " : order === "Restore a backup" ? "over " : ""}${type} ${guest.vmid} (${guest.name}) on ${guest.node}, ${clusterName}`;
	}
	const { vmid, node, storage } = act.fields as Fields;
	const about = order.endsWith("node") ? node : order.endsWith("storage") ? storage : vmid === undefined ? "" : vmid;
	return `${order} ${order.startsWith("Restore") ? "as guest " : ""}${about}, ${clusterName}`;
}

/** What is lost or interrupted, or empty. */
export function riskOf({ act }: Pick<ChangeQuestion, "act">): string {
	return act.kind === "request" ? "A raw call of the Proxmox API." : asked(act.workflow, act.fields).risk;
}

/** Every argument but the guest's number, one line each. */
export function details({ act, guest }: Pick<ChangeQuestion, "act" | "guest">): string[] {
	const given: Fields = act.kind === "request" ? act.params : act.fields;
	return Object.entries(given)
		.filter(([name]) => guest === null || name !== "vmid")
		.map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
}

/** The whole question as text: where no page lays it out. */
export function describeQuestion(question: ChangeQuestion): string {
	const risk = riskOf(question);
	const all = details(question);
	return [headline(question), ...(risk === "" ? [] : [risk]), ...(all.length === 0 ? [] : [all.join("; ")])].join(
		". ",
	);
}
