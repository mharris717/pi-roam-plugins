// Who may drive: Control on the thing, and for a managed browser the machine Pi Roam runs on as well (Use for a person,
// Work for an agent), since the browser reaches what that machine reaches. A call is checked as it comes; a socket
// follows the same answers for as long as it is open.

import {
	type Caller,
	type Ctx,
	forbidden,
	type PiRoamPrincipal,
	type Reference,
	type Self,
	type ThingId,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { givesTo, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAccess, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import type { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { messages } from "./messages.ts";

/** Refuses a call of a caller who may not use the machine Pi Roam runs on, read now. */
export type MachineCheck = (ctx: Ctx<PiRoamPrincipal>) => Promise<void>;

/** The check of `caller`'s calls in `workspace` (in a factory only). */
export function machineCheck(self: Self<PiRoamPrincipal>, workspace: WorkspaceId, caller: Caller): MachineCheck {
	const things = self.get(Things, {});
	const device = self.get(OneThing, { kind: ThisDevice.name }).thing;
	return async (ctx) => {
		if (caller.kind === "server") return;
		const machine = device.value;
		if (machine === "") throw noMachine();
		checkMachine(machine, caller, await machineAnswer(things, workspace, machine, caller, ctx));
	};
}

/** Whether `caller` may use the machine Pi Roam runs on, live (in a factory only). */
export function usesMachine(self: Self<PiRoamPrincipal>, workspace: WorkspaceId, caller: Caller): Watchable<boolean> {
	const device = self.get(OneThing, { kind: ThisDevice.name }).thing;
	return self.derive([givesTo(self, workspace, caller), device], ([answers, machine]) => {
		const answer = Object.hasOwn(answers, machine) ? answers[machine] : undefined;
		return caller.kind === "server" || machineAccess(caller, answer) === "use";
	});
}

/** Whether `caller` has tick `tick` on `thing`, live (in a factory only). */
export function hasTick(
	self: Self<PiRoamPrincipal>,
	{ workspace, thing, caller, tick }: { workspace: WorkspaceId; thing: ThingId; caller: Caller; tick: string },
): Watchable<boolean> {
	return self.derive([givesTo(self, workspace, caller)], ([answers]) =>
		Object.hasOwn(answers, thing) ? answers[thing]!.ticks.includes(tick) : false,
	);
}

/** The address of `path` signed in as the caller of `ctx`, for one socket; refused without a person's sign-in. */
export async function socketAddress(
	signIns: Reference<typeof SignIns>,
	path: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	const { principal } = ctx;
	if (principal?.kind !== "person" || principal.signIn === undefined) {
		throw forbidden("browser: watching needs a sign-in", { message: messages.message("noSignIn") });
	}
	return (await signIns.urlToken({ signIn: principal.signIn, path }, ctx)).url;
}

function noMachine(): Error {
	return forbidden("browser: the machine Pi Roam runs on is not available here", {
		message: messages.message("needsMachine"),
	});
}
