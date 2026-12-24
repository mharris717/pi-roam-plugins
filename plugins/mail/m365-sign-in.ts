// Signing in to a Microsoft 365 account: OAuth's device code grant (RFC 8628) as Auth's flow `M365_FLOW`, and new access
// tokens from the refresh token it answers. The person opens Microsoft's page themselves and types a code there, so no
// password and no return address comes near Pi. The app registration is the person's own (a public client: it has no
// secret), named by the mailbox's settings. What Microsoft's server answers stays out of failures, but for its codes.

import {
	type Ctx,
	type JsonValue,
	obj,
	type PiRoamPrincipal,
	type Static,
	sleep,
	str,
} from "@earendil-works/pi-roam/v1";
import type { CredentialFlow } from "@earendil-works/pi-roam/v1/server/auth";
import { SignInRefused } from "./account.ts";
import { M365_FLOW, type M365Settings, type MailboxId, type MailSettings } from "./contract.ts";
import { messages } from "./messages.ts";
import { MailStore } from "./store.ts";

/** Microsoft's sign-in server and Graph; a stand-in's in tests, by the server's own environment. */
const LOGIN = process.env.PI_ROAM_MAIL_M365_LOGIN ?? "https://login.microsoftonline.com";
export const GRAPH = process.env.PI_ROAM_MAIL_GRAPH ?? "https://graph.microsoft.com/v1.0";

const ANSWER_MS = 30_000;

/** What a finished sign-in leaves in the vault. */
export const M365Credential = obj({
	tenant: str(),
	client: str(),
	refresh: str(),
	/** The permissions the person gave. */
	scope: str(),
	/** Who signed in. */
	account: str(),
});
export type M365Credential = Static<typeof M365Credential>;

/** A failure in words for the person. */
export class SignInFailure extends Error {}

const SEND = "Mail.Send";

/** What to ask for: sending only where an Admin lets this mailbox send that way. */
function scopesOf(settings: MailSettings): string {
	const sends = settings.sending && settings.outbound?.kind === "m365";
	return `offline_access User.Read Mail.ReadWrite${sends ? ` ${SEND}` : ""}`;
}

/** Whether permissions `scope` let Pi send as the person. */
export function sendsWith(scope: string): boolean {
	return scope.split(/\s+/).some((one) => one.toLowerCase().endsWith("mail.send"));
}

type TokenAnswer = {
	readonly access_token?: string;
	readonly refresh_token?: string;
	readonly expires_in?: number;
	readonly scope?: string;
	readonly error?: string;
	readonly error_description?: string;
};

async function post(
	{ tenant }: Pick<M365Settings, "tenant">,
	path: "devicecode" | "token",
	fields: Readonly<Record<string, string>>,
	signal: AbortSignal | undefined,
): Promise<unknown> {
	const response = await fetch(`${LOGIN}/${encodeURIComponent(tenant)}/oauth2/v2.0/${path}`, {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.any([AbortSignal.timeout(ANSWER_MS), ...(signal === undefined ? [] : [signal])]),
		body: new URLSearchParams(fields),
	}).catch(() => {
		signal?.throwIfAborted();
		throw new SignInFailure("Microsoft's sign-in server can't be reached");
	});
	const answer: unknown = await response.json().catch(() => undefined);
	if (typeof answer !== "object" || answer === null) {
		throw new SignInFailure(`Microsoft's sign-in server answered HTTP ${response.status}`);
	}
	return answer;
}

/** The failure `answer` names, with Microsoft's code for it (`AADSTS7000218`), which its help is found by. */
function refusalOf({ error, error_description }: TokenAnswer): SignInFailure {
	const code = /^AADSTS\d+/.exec(error_description ?? "")?.[0];
	const kind = /^[a-z_]{1,60}$/.test(error ?? "") ? error : "unknown error";
	return new SignInFailure(`Microsoft refused the sign-in (${code ?? kind})`);
}

/** The flow: started by a mailbox for itself (`startSignIn`), behind its Edit tick. */
export function m365Flow(): CredentialFlow {
	return {
		flow: M365_FLOW,
		failures: "own",
		methods: [{ method: "device", label: messages.message("signInMicrosoft") }],
		run: async (interaction, { thing }, ctx: Ctx<PiRoamPrincipal>): Promise<JsonValue> => {
			const mailbox = thing as MailboxId | null;
			const box = mailbox === null ? null : await (await ctx.get(MailStore, {})).box({ mailbox }, ctx);
			const inbound = box?.settings.inbound;
			if (box === null || inbound?.kind !== "m365") {
				throw new SignInFailure("Set the mailbox to Microsoft 365 and save first");
			}
			const { signal } = interaction;
			const scope = scopesOf(box.settings);
			const asked = (await post(
				inbound,
				"devicecode",
				{ client_id: inbound.client, scope },
				signal,
			)) as TokenAnswer & {
				readonly device_code?: string;
				readonly user_code?: string;
				readonly verification_uri?: string;
				readonly interval?: number;
			};
			const { device_code, user_code, verification_uri } = asked;
			if (device_code === undefined || user_code === undefined || verification_uri === undefined) {
				throw refusalOf(asked);
			}
			const lasts = asked.expires_in ?? 900;
			let wait = Math.max(1, asked.interval ?? 5);
			interaction.notify({
				type: "device_code",
				userCode: user_code,
				verificationUri: verification_uri,
				intervalSeconds: wait,
				expiresInSeconds: lasts,
			});
			const until = Date.now() + lasts * 1_000;
			while (Date.now() < until) {
				await sleep(wait * 1_000, ctx);
				signal.throwIfAborted();
				const answer = (await post(
					inbound,
					"token",
					{
						grant_type: "urn:ietf:params:oauth:grant-type:device_code",
						client_id: inbound.client,
						device_code,
					},
					signal,
				)) as TokenAnswer;
				if (answer.error === "authorization_pending") continue;
				if (answer.error === "slow_down") {
					wait += 5;
					continue;
				}
				if (answer.error === "authorization_declined") throw new SignInFailure("The sign-in was declined");
				if (answer.error === "expired_token") break;
				if (answer.access_token === undefined || answer.refresh_token === undefined) throw refusalOf(answer);
				const credential: M365Credential = {
					tenant: inbound.tenant,
					client: inbound.client,
					refresh: answer.refresh_token,
					scope: answer.scope ?? scope,
					account: await accountOf(answer.access_token, signal),
				};
				return credential;
			}
			throw new SignInFailure("The code ran out. Sign in again");
		},
	};
}

/** Whose account `token` opens. */
async function accountOf(token: string, signal: AbortSignal): Promise<string> {
	const response = await fetch(`${GRAPH}/me?$select=mail,userPrincipalName`, {
		redirect: "error",
		signal: AbortSignal.any([AbortSignal.timeout(ANSWER_MS), signal]),
		headers: { Authorization: `Bearer ${token}` },
	}).catch(() => {
		signal.throwIfAborted();
		throw new SignInFailure("Microsoft Graph can't be reached");
	});
	const me = (response.ok ? await response.json().catch(() => ({})) : {}) as {
		readonly mail?: string | null;
		readonly userPrincipalName?: string;
	};
	const account = me.mail ?? me.userPrincipalName ?? "";
	if (account === "") throw new SignInFailure(`Microsoft Graph did not say who signed in (HTTP ${response.status})`);
	return account.slice(0, 320);
}

/** A new access token, how long it lasts, and the refresh token to use from now on. */
export async function refreshed(
	credential: M365Credential,
	signal: AbortSignal | undefined,
): Promise<{ readonly access: string; readonly lastsMs: number; readonly refresh: string }> {
	const answer = (await post(
		credential,
		"token",
		{ grant_type: "refresh_token", client_id: credential.client, refresh_token: credential.refresh },
		signal,
	)) as TokenAnswer;
	if (answer.access_token === undefined) {
		if (answer.error === "invalid_grant")
			throw new SignInRefused("The Microsoft sign-in ended. Sign in again in Settings");
		throw refusalOf(answer);
	}
	return {
		access: answer.access_token,
		lastsMs: (answer.expires_in ?? 3_600) * 1_000,
		refresh: answer.refresh_token ?? credential.refresh,
	};
}
