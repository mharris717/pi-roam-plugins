// One message read: its headers, its plain text, its attachments, and what triage does with it.

import { Button, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Mailbox, readBytes, saveBytes } from "./bytes.ts";
import { MAIL_STATUSES, type MailDetail, type MailStatus } from "./contract.ts";
import type { Start } from "./draft.tsx";
import { parseMail } from "./eml.ts";
import { BodyChoice } from "./eml-viewer.tsx";
import { Filing, type Marks } from "./filing.tsx";
import { Formatted } from "./formatted.tsx";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { Attachments, Choice, fullDate, HeaderLine, Labelled, shownAddress, useLoaded } from "./parts.tsx";

/** Each status's name. */
export const STATUS_TEXT = {
	new: "statusNew",
	todo: "statusTodo",
	waiting: "statusWaiting",
	done: "statusDone",
	junk: "statusJunk",
} as const satisfies Record<MailStatus, string>;

/** The longest quote a reply starts with. */
const QUOTE_MAX = 10_000;

export function Message({
	mail,
	revision,
	read,
	write,
	onReply,
	onGone,
	inAccount,
	onFiled = () => {},
}: {
	readonly mail: string;
	readonly revision: number;
	readonly read: Mailbox<"read">;
	readonly write: Mailbox<"write"> | undefined;
	readonly onReply: (start: Start) => void;
	readonly onGone: () => void;
	/** How the mail account lists it, when it was opened from there; `onFiled`: that changed. */
	readonly inAccount?: Marks;
	readonly onFiled?: () => void;
}) {
	const { t } = useMessages(messages);
	const { value, error } = useLoaded((context) => read.readMail({ mail }, context), `${mail} ${revision}`);
	const action = useAction();
	const [confirming, setConfirming] = useState(false);
	const [as, setAs] = useState<"html" | "text">("text");
	if (value === undefined) {
		return error === undefined ? <p className={styles.quiet}>{t("loading")}</p> : <ErrorLine text={error} />;
	}
	const { row, files } = value;
	const addresses = (list: MailDetail["to"]) => list.map(shownAddress).join(", ");
	const elsewhere = value.replyTo.some(({ address }) => address.toLowerCase() !== row.from.address.toLowerCase());
	const download = (name: string, index?: number) =>
		action.run(async (context) => {
			const parts = await readBytes(read, { mail, ...(index === undefined ? {} : { index }) }, context);
			saveBytes(parts, name);
		});
	const reply = () => {
		const quote = value.text
			.slice(0, QUOTE_MAX)
			.split("\n")
			.map((line) => (line === "" ? ">" : `> ${line}`))
			.join("\n");
		onReply({
			to: (value.replyTo.length > 0 ? value.replyTo : [row.from]).map(({ address }) => address),
			subject: /^re:/i.test(row.subject) ? row.subject : `Re: ${row.subject}`,
			text: `\n\n${t("quoted", fullDate(row.receivedAt), shownAddress(row.from))}\n${quote}`,
			inReplyTo: mail,
		});
	};
	return (
		<article className={styles.message} data-mail-message={mail}>
			<h2 className={styles.subject}>{row.subject === "" ? t("noSubject") : row.subject}</h2>
			<dl className={styles.headers}>
				<HeaderLine label={t("from")} value={shownAddress(row.from)} />
				<HeaderLine label={t("to")} value={addresses(value.to)} />
				<HeaderLine label={t("cc")} value={addresses(value.cc)} />
				{elsewhere && <HeaderLine label={t("replyTo")} value={addresses(value.replyTo)} />}
				<HeaderLine label={t("date")} value={fullDate(row.receivedAt)} />
			</dl>
			{elsewhere && <p className={styles.warning}>{t("replyToDiffers")}</p>}
			{write !== undefined && (
				<div className={styles.actions}>
					<Choice
						aria-label={t("statusLabel")}
						disabled={action.pending}
						options={MAIL_STATUSES.map((status) => ({ value: status, label: t(STATUS_TEXT[status]) }))}
						value={row.status}
						onChange={(status) =>
							void action.run((context) => write.setStatus({ mails: [mail], status }, context))
						}
					/>
					<Button data-mail-reply="" hierarchy="secondary" onClick={reply}>
						{t("reply")}
					</Button>
					{confirming ? (
						<>
							<Button
								hierarchy="secondary"
								pending={action.pending}
								semantic="negative"
								onClick={async () => {
									const result = await action.run((context) => write.removeMail({ mail }, context));
									if (result.kind === "done") onGone();
								}}
							>
								{t("confirmRemove")}
							</Button>
							<Button hierarchy="tertiary" onClick={() => setConfirming(false)}>
								{t("cancel")}
							</Button>
						</>
					) : (
						<Button hierarchy="tertiary" onClick={() => setConfirming(true)}>
							{t("remove")}
						</Button>
					)}
				</div>
			)}
			<ErrorLine text={action.error ?? error} />
			{value.html && <BodyChoice as={as} onChange={setAs} />}
			{as === "html" ? (
				<Original mail={mail} name={row.subject === "" ? t("noSubject") : row.subject} read={read} />
			) : (
				<>
					<div className={styles.words} data-mail-text="">
						{value.text}
					</div>
					{value.cut && <p className={styles.quiet}>{t("textCut")}</p>}
				</>
			)}
			<Attachments disabled={action.pending} files={files} onPick={(index, name) => void download(name, index)} />
			<div className={styles.actions}>
				<Button
					disabled={action.pending}
					hierarchy="tertiary"
					onClick={() => void download(`${mail.slice(0, 12)}.eml`)}
				>
					{t("download")}
				</Button>
			</div>
			{write !== undefined && row.ref !== "" && (
				<Filing known={inAccount} mailRef={row.ref} write={write} onFiled={onFiled} />
			)}
			<Note key={mail} mail={mail} note={row.note} write={write} />
		</article>
	);
}

/** The message as its sender laid it out: the page reads the original and makes it safe itself. */
function Original({
	mail,
	name,
	read,
}: {
	readonly mail: string;
	readonly name: string;
	readonly read: Mailbox<"read">;
}) {
	const { t } = useMessages(messages);
	const { value, error } = useLoaded(async (context) => {
		const parts = await readBytes(read, { mail }, context);
		return parseMail(new Uint8Array(await new Blob(parts).arrayBuffer()));
	}, mail);
	if (error !== undefined) return <ErrorLine text={error} />;
	return value === undefined ? <p className={styles.quiet}>{t("loading")}</p> : <Formatted mail={value} name={name} />;
}

/** The message's note: a field for whoever triages, its words for a reader. */
function Note({
	mail,
	note,
	write,
}: {
	readonly mail: string;
	readonly note: string;
	readonly write: Mailbox<"write"> | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	// What was typed and is not saved; none: the field follows the note as it is.
	const [typed, setTyped] = useState<string>();
	if (write === undefined) {
		return note === "" ? null : (
			<section>
				<h3 className={styles.label}>{t("note")}</h3>
				<div className={styles.words}>{note}</div>
			</section>
		);
	}
	return (
		<form
			className={styles.note}
			onSubmit={async (event) => {
				event.preventDefault();
				if (typed === undefined) return;
				const result = await action.run((context) => write.setNote({ mail, note: typed }, context));
				if (result.kind === "done") setTyped((now) => (now === typed ? undefined : now));
			}}
		>
			<Labelled label={t("note")}>
				<TextArea
					maxLength={2_000}
					name="note"
					placeholder={t("notePlaceholder")}
					rows={2}
					value={typed ?? note}
					onChange={(event) => setTyped(event.currentTarget.value)}
				/>
			</Labelled>
			{typed !== undefined && typed !== note && (
				<div className={styles.actions}>
					<Button hierarchy="secondary" pending={action.pending} type="submit">
						{t("saveNote")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</form>
	);
}
