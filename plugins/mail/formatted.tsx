// A message's HTML as its sender laid it out, in a frame that can do nothing (`safe-html.ts`, `pages.ts`).

import { ErrorLine, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { MailPages } from "./contract.ts";
import type { ParsedMail } from "./eml.ts";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { useLoaded } from "./parts.tsx";
import { type SafePage, safePage } from "./safe-html.ts";

/** The characters one call carries: three bytes each at most, below a link's frame. */
const PUT_CHARS = 300_000;

/** The pages have no state to read. */
const NO_STATE = [] as const;

export function Formatted({ mail, name }: { readonly mail: ParsedMail; readonly name: string }) {
	const { t } = useMessages(messages);
	const page = useMemo(() => safePage(mail.html, mail.files), [mail]);
	if (page === undefined) return <ErrorLine text={t("htmlTooLong")} />;
	return (
		<>
			{page.leftOut > 0 && (
				<p className={styles.quiet} data-mail-left-out={page.leftOut}>
					{t("picturesLeftOut", page.leftOut)}
				</p>
			)}
			<Frame name={name} page={page} />
		</>
	);
}

function Frame({ page: { html }, name }: { readonly page: SafePage; readonly name: string }) {
	const { t } = useMessages(messages);
	const hold = useHeld(MailPages, {}, NO_STATE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { value, error } = useLoaded(
		async (context) => {
			const page = crypto.randomUUID();
			for (let at = 0; held !== undefined; at += PUT_CHARS) {
				const last = at + PUT_CHARS >= html.length;
				const address = await held.plain.put({ page, html: html.slice(at, at + PUT_CHARS), last }, context);
				if (address !== null || last) return address ?? undefined;
			}
			return undefined;
		},
		`${held === undefined} ${name}`,
	);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (error !== undefined) return <ErrorLine text={error} />;
	if (value === undefined) return <p className={styles.quiet}>{t("loading")}</p>;
	return (
		<iframe
			className={styles.frame}
			data-mail-frame=""
			referrerPolicy="no-referrer"
			sandbox=""
			src={value}
			title={name}
		/>
	);
}
