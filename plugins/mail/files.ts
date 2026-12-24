// The original messages on disk: `<dataDir>/mail/<mailbox>/<message>.eml`, readable by the server's user only. The
// tables hold what the lists show; a message's text and attachments are read from here.

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import type { MailboxId } from "./contract.ts";

/** The id of the message whose bytes are `raw`. */
export function mailIdOf(raw: Uint8Array): string {
	return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

/** The folder of mailbox `mailbox`. An id is encoded, so it always names one folder below `mail`. */
function folderOf(dataDir: string, mailbox: MailboxId): string {
	return join(dataDir, "mail", encodeURIComponent(mailbox).replace(/\./g, "%2E"));
}

/** Keeps `raw` as message `mail`, whole or not at all. */
export async function keepRaw(dataDir: string, mailbox: MailboxId, mail: string, raw: Uint8Array): Promise<void> {
	const folder = folderOf(dataDir, mailbox);
	await mkdir(folder, { recursive: true, mode: 0o700 });
	const next = join(folder, `.${uuidv7()}.tmp`);
	try {
		await writeFile(next, raw, { mode: 0o600 });
		await rename(next, join(folder, `${mail}.eml`));
	} catch (error) {
		await rm(next, { force: true });
		throw error;
	}
}

/** Message `mail`'s bytes; `undefined` when they are not here. */
export async function readRaw(dataDir: string, mailbox: MailboxId, mail: string): Promise<Uint8Array | undefined> {
	try {
		return await readFile(join(folderOf(dataDir, mailbox), `${mail}.eml`));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/** Removes message `mail`, or every message of the mailbox without one. Safe to repeat. */
export async function removeRaw(dataDir: string, mailbox: MailboxId, mail?: string): Promise<void> {
	const folder = folderOf(dataDir, mailbox);
	await rm(mail === undefined ? folder : join(folder, `${mail}.eml`), { recursive: true, force: true });
}
