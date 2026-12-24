// The file pane's viewer of `.eml` files: a message read right where the file is, in no mailbox. The page itself reads
// the file, as the person who opened it.

import { SegmentedControl } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useState } from "react";
import { saveBytes } from "./bytes.ts";
import { MESSAGE_BYTES_MAX, TEXT_MAX } from "./contract.ts";
import { type ParsedMail, parseMail } from "./eml.ts";
import { Formatted } from "./formatted.tsx";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { Attachments, fullDate, HeaderLine, shownAddress, useLoaded } from "./parts.tsx";

export function EmlViewer({ file, onStatus }: FileViewerProps) {
	const { t } = useMessages(messages);
	const { value, error } = useLoaded(async (context) => {
		if (file.size > MESSAGE_BYTES_MAX) return "tooLarge" as const;
		const signal = context.abortSignal;
		const response = await fetch(await file.url("once", context), signal === undefined ? {} : { signal });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const bytes = new Uint8Array(await response.arrayBuffer());
		return parseMail(bytes).catch(() => "notMail" as const);
	}, `${file.path} ${file.size}`);
	const failure = error ?? (typeof value === "string" ? t(value) : undefined);
	const loaded = value !== undefined;
	useEffect(() => {
		if (failure !== undefined) onStatus({ kind: "failed", text: failure });
		else onStatus({ kind: loaded ? "shown" : "loading" });
	}, [failure, loaded, onStatus]);
	return value === undefined || typeof value === "string" ? null : (
		<Shown key={file.path} mail={value} path={file.path} />
	);
}

function Shown({ mail, path }: { readonly mail: ParsedMail; readonly path: string }) {
	const { t } = useMessages(messages);
	const [as, setAs] = useState<"html" | "text">(mail.html === "" ? "text" : "html");
	const list = (addresses: ParsedMail["to"]) => addresses.map(shownAddress).join(", ");
	const from = mail.from.address.toLowerCase();
	const elsewhere = mail.replyTo.some(({ address }) => address.toLowerCase() !== from);
	return (
		<article className={styles.viewer} data-mail-viewer="">
			<h2 className={styles.subject}>{mail.subject === "" ? t("noSubject") : mail.subject}</h2>
			<dl className={styles.headers}>
				<HeaderLine label={t("from")} value={shownAddress(mail.from)} />
				<HeaderLine label={t("to")} value={list(mail.to)} />
				<HeaderLine label={t("cc")} value={list(mail.cc)} />
				{elsewhere && <HeaderLine label={t("replyTo")} value={list(mail.replyTo)} />}
				{mail.sentAt !== undefined && <HeaderLine label={t("date")} value={fullDate(mail.sentAt)} />}
			</dl>
			{elsewhere && <p className={styles.warning}>{t("replyToDiffers")}</p>}
			<Attachments
				files={mail.files.map(({ name, bytes }, index) => ({ index, name, size: bytes.length }))}
				onPick={(index) => {
					const { name, bytes } = mail.files[index]!;
					saveBytes([new Uint8Array(bytes)], name);
				}}
			/>
			{mail.html !== "" && <BodyChoice as={as} onChange={setAs} />}
			{as === "html" ? (
				<Formatted mail={mail} name={path} />
			) : (
				<>
					<div className={styles.words} data-mail-text="">
						{mail.text.slice(0, TEXT_MAX)}
					</div>
					{mail.text.length > TEXT_MAX && <p className={styles.quiet}>{t("textCut")}</p>}
				</>
			)}
		</article>
	);
}

/** Text or as laid out by its sender. */
export function BodyChoice({
	as,
	onChange,
}: {
	readonly as: "html" | "text";
	readonly onChange: (as: "html" | "text") => void;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.actions}>
			<SegmentedControl.Root
				aria-label={t("showAs")}
				density="compact"
				value={[as]}
				onValueChange={([next]) => {
					if (next === "html" || next === "text") onChange(next);
				}}
			>
				<SegmentedControl.Item value="text">{t("asText")}</SegmentedControl.Item>
				<SegmentedControl.Item value="html">{t("asHtml")}</SegmentedControl.Item>
			</SegmentedControl.Root>
		</div>
	);
}
