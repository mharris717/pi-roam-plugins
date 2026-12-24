// Which repository locations and storage credentials are taken. Restic runs as the machine's own user, so a location
// must never be able to start a program of its choosing (rclone connection strings, ssh options) or carry a password
// that would then show in the page.

import { invalid } from "@earendil-works/pi-roam/v1";
import type { Credential } from "./contract.ts";
import { messages } from "./messages.ts";

const REMOTE = ["rest", "s3", "sftp", "b2", "azure", "gs", "swift", "rclone"] as const;

/** The environment variables Restic's storage backends read their credentials from. */
const CREDENTIALS = new Set([
	"AWS_ACCESS_KEY_ID",
	"AWS_SECRET_ACCESS_KEY",
	"AWS_SESSION_TOKEN",
	"AWS_DEFAULT_REGION",
	"AWS_PROFILE",
	"AWS_SHARED_CREDENTIALS_FILE",
	"RESTIC_AWS_ASSUME_ROLE_ARN",
	"RESTIC_AWS_ASSUME_ROLE_SESSION_NAME",
	"RESTIC_AWS_ASSUME_ROLE_EXTERNAL_ID",
	"RESTIC_AWS_ASSUME_ROLE_POLICY",
	"RESTIC_AWS_ASSUME_ROLE_REGION",
	"RESTIC_AWS_ASSUME_ROLE_STS_ENDPOINT",
	"RESTIC_REST_USERNAME",
	"RESTIC_REST_PASSWORD",
	"B2_ACCOUNT_ID",
	"B2_ACCOUNT_KEY",
	"AZURE_ACCOUNT_NAME",
	"AZURE_ACCOUNT_KEY",
	"AZURE_ACCOUNT_SAS",
	"AZURE_ENDPOINT_SUFFIX",
	"AZURE_FORCE_CLI_CREDENTIAL",
	"GOOGLE_PROJECT_ID",
	"GOOGLE_APPLICATION_CREDENTIALS",
	"GOOGLE_ACCESS_TOKEN",
	"ST_AUTH",
	"ST_USER",
	"ST_KEY",
	"OS_AUTH_URL",
	"OS_REGION_NAME",
	"OS_USERNAME",
	"OS_USER_ID",
	"OS_PASSWORD",
	"OS_TENANT_ID",
	"OS_TENANT_NAME",
	"OS_USER_DOMAIN_NAME",
	"OS_USER_DOMAIN_ID",
	"OS_PROJECT_NAME",
	"OS_PROJECT_DOMAIN_NAME",
	"OS_PROJECT_DOMAIN_ID",
	"OS_TRUST_ID",
	"OS_APPLICATION_CREDENTIAL_ID",
	"OS_APPLICATION_CREDENTIAL_NAME",
	"OS_APPLICATION_CREDENTIAL_SECRET",
	"OS_STORAGE_URL",
	"OS_AUTH_TOKEN",
]);

function refuse(why: string): Error {
	return invalid("args", `restic: location refused: ${why}`, { message: messages.message("badLocation", why) });
}

/** `location` trimmed and checked. */
export function parseLocation(location: string): string {
	const text = location.trim();
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
	if (/[\x00-\x1f\x7f]/.test(text)) throw refuse("it holds control characters.");
	if (text.startsWith("/")) return text;
	const scheme = text.slice(0, text.indexOf(":"));
	if (!REMOTE.some((each) => each === scheme))
		throw refuse("use an absolute folder path or one of Restic's storage prefixes.");
	const rest = text.slice(scheme.length + 1);
	if (rest === "") throw refuse("nothing follows the storage prefix.");
	if (scheme === "sftp") {
		const host = rest.replace(/^\/\//, "").replace(/^[^@/]*@/, "");
		if (rest.startsWith("-") || rest.startsWith("//-") || host.startsWith("-"))
			throw refuse("an SFTP host can't start with a dash.");
		if (/^(\/\/)?[^@/]*:[^@/]*@/.test(rest))
			throw refuse("SFTP signs in with the machine's SSH keys, not a password.");
		return text;
	}
	// A configured remote's name only: `:sftp,ssh=…:` and `name,option=…:` set options, some of which run programs.
	if (scheme === "rclone" && !/^[\w][\w.+@ -]*:[^:]*$/.test(rest))
		throw refuse("name a remote from the machine's rclone configuration, such as rclone:nas:backups.");
	if (/^(https?:\/\/)?[^/]*@/.test(rest) && scheme !== "rclone")
		throw refuse("keep the user name and password out of it and enter them as storage credentials.");
	return text;
}

/** Refuses any variable that isn't a storage credential, so none can change how Restic itself runs. */
export function parseCredentials(credentials: readonly Credential[]): Credential[] {
	return credentials.map(({ name, value }) => {
		if (!CREDENTIALS.has(name) || value.includes("\0")) {
			throw invalid("args", `restic: unsupported credential ${JSON.stringify(name)}`, {
				message: messages.message("badCredential", name),
			});
		}
		return { name, value };
	});
}
