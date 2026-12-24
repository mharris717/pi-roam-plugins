// How a vault's source is checked, judged by device policy and reached. Server code: the page checks only that the
// fields are filled in.

import {
	type Caller,
	type Ctx,
	forbidden,
	isFullPath,
	type PiRoamPrincipal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, type ThingRuns, Things } from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { messages, type VaultSource } from "./contract.ts";
import { refusal } from "./problems.ts";

/** `source` as stored: its addresses and paths checked, and for a program, that `caller` may run one here. */
export async function checkedSource(
	source: VaultSource,
	workspace: WorkspaceId,
	caller: Caller,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<VaultSource> {
	if (source.kind === "http") {
		return {
			kind: "http",
			url: checkUrl(source.url),
			...(source.webUrl === undefined ? {} : { webUrl: checkUrl(source.webUrl) }),
		};
	}
	if (!isFullPath(source.vault)) throw refusal("bad-path", "not a full path", messages.message("missingVault"));
	if (source.keyFile !== undefined && !isFullPath(source.keyFile)) {
		throw refusal("bad-path", "not a full path", messages.message("badKeyFile"));
	}
	// Running a program passes the machine's own rule, as a session's command there would.
	if (caller.kind !== "server") {
		const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
		const answer =
			device === "" ? undefined : await machineAnswer(await ctx.get(Things, {}), workspace, device, caller, ctx);
		if (!machineAvailable(caller, answer)) {
			throw forbidden("keepass: a local vault runs a program on This device, which the caller may not use here", {
				message: messages.message("needsDevice"),
			});
		}
	}
	return source;
}

/** `text` as an address to save, or a refusal: the password goes to a server's on every call. */
export function checkUrl(text: string): string {
	const bad = () => refusal("bad-url", "not an http or https address", messages.message("badUrl"));
	let url: URL;
	try {
		url = new URL(text.trim());
	} catch {
		throw bad();
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") throw bad();
	if (url.username !== "" || url.password !== "" || url.hash !== "") throw bad();
	if (url.protocol === "http:" && !isLoopback(url.hostname)) {
		throw refusal("needs-https", "plain http is for this machine only", messages.message("needsHttps"));
	}
	return url.href;
}

function isLoopback(hostname: string): boolean {
	return hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

/** A local source's arguments: the password is never among them (it goes in the environment). */
export function processArgs(source: Extract<VaultSource, { kind: "process" }>): string[] {
	return [
		"--transport",
		"stdio",
		"--kdbx",
		source.vault,
		...(source.keyFile === undefined ? [] : ["--key-file", source.keyFile]),
	];
}

/** What a vault runs, as device policy judges it. */
export function runsOf(source: VaultSource): ThingRuns {
	return source.kind === "http"
		? { kind: "url", url: source.url }
		: { kind: "command", command: source.command, args: processArgs(source), folder: null };
}
