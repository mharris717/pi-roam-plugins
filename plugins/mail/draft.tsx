// An outbound message on the page: read whole (`DraftText`, what a person approves) and written (`Compose`).

import { Button, Input, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useState } from "react";
import type { Mailbox } from "./bytes.ts";
import { BODY_MAX, type DraftContent, type DraftRow, type MailAddress } from "./contract.ts";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { HeaderLine, Labelled, shownAddress } from "./parts.tsx";

/** A draft exactly as it would be sent. */
export function DraftText({ draft, from }: { readonly draft: DraftRow; readonly from: MailAddress }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.draftText}>
			<dl className={styles.headers}>
				<HeaderLine label={t("from")} value={from.address === "" ? "" : shownAddress(from)} />
				<HeaderLine label={t("to")} value={draft.to.join(", ")} />
				<HeaderLine label={t("cc")} value={draft.cc.join(", ")} />
				<HeaderLine label={t("bcc")} value={draft.bcc.join(", ")} />
				<HeaderLine label={t("subject")} value={draft.subject === "" ? t("noSubject") : draft.subject} />
			</dl>
			<div className={styles.words} data-mail-draft-text="">
				{draft.text}
			</div>
			{draft.state === "unknown" ? (
				<p className={styles.warning}>{t("unknownHint")}</p>
			) : draft.detail !== "" ? (
				<p className={draft.state === "failed" ? styles.failure : styles.warning}>{draft.detail}</p>
			) : null}
		</div>
	);
}

/** A draft and its sender as a person has them before their eyes. */
type Seen = { readonly draft: DraftRow; readonly from: MailAddress };

/**
 * What a person may approve: the draft they have read. Once it or its sender changes under them, the one they read
 * stays, `changed`, until they ask for the new one (`showNew`): nobody sends words that came in while they reached for
 * the button.
 */
export function useSeen(
	draft: DraftRow | null | undefined,
	from: MailAddress,
): { readonly seen: Seen | undefined; readonly changed: boolean; readonly showNew: () => void } {
	const [first, setFirst] = useState<Seen>();
	const now = draft === null || draft === undefined ? undefined : { draft, from };
	if (first === undefined && now !== undefined) setFirst(now);
	const changed =
		first !== undefined &&
		now !== undefined &&
		(first.draft.revision !== draft?.revision ||
			first.from.address !== from.address ||
			first.from.name !== from.name);
	return { seen: changed ? first : now, changed, showNew: () => setFirst(now) };
}

/** Says that the draft shown is no longer the draft, and offers the one that is. */
export function ChangedDraft({ onShow }: { readonly onShow: () => void }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.warning} data-mail-changed="" role="alert">
			<p className={styles.warningText}>{t("changedNow")}</p>
			<div className={styles.actions}>
				<Button hierarchy="secondary" onClick={onShow}>
					{t("showChanged")}
				</Button>
			</div>
		</div>
	);
}

/** What a composer starts from. */
export type Start = Partial<Omit<DraftContent, "to" | "cc" | "bcc">> & {
	readonly to?: readonly string[];
	readonly cc?: readonly string[];
	readonly bcc?: readonly string[];
	/** The draft edited; none: a new one. */
	readonly draft?: { readonly id: string; readonly revision: number };
};

/** The addresses written in `text`. */
function split(text: string): string[] {
	return text
		.split(/[,;\n]/)
		.map((address) => address.trim())
		.filter((address) => address !== "");
}

/** A draft written or changed: saved to the outbox, never sent from here. */
export function Compose({
	write,
	start,
	onDone,
	onCancel,
}: {
	readonly write: Mailbox<"write">;
	readonly start: Start;
	readonly onDone: () => void;
	readonly onCancel: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [to, setTo] = useState(start.to?.join(", ") ?? "");
	const [cc, setCc] = useState(start.cc?.join(", ") ?? "");
	const [bcc, setBcc] = useState(start.bcc?.join(", ") ?? "");
	const [subject, setSubject] = useState(start.subject ?? "");
	const [text, setText] = useState(start.text ?? "");
	const save = async (event: FormEvent) => {
		event.preventDefault();
		const content: DraftContent = {
			to: split(to),
			cc: split(cc),
			bcc: split(bcc),
			subject,
			text,
			...(start.inReplyTo === undefined ? {} : { inReplyTo: start.inReplyTo }),
		};
		const result = await action.run((context) =>
			start.draft === undefined
				? write.makeDraft({ content }, context)
				: write.changeDraft({ draft: start.draft.id, revision: start.draft.revision, content }, context),
		);
		if (result.kind === "done") onDone();
	};
	return (
		<form className={styles.compose} data-mail-compose="" onSubmit={(event) => void save(event)}>
			<Labelled label={t("to")}>
				<Input name="to" required value={to} onChange={(event) => setTo(event.currentTarget.value)} />
			</Labelled>
			<div className={styles.pair}>
				<Labelled label={t("cc")}>
					<Input name="cc" value={cc} onChange={(event) => setCc(event.currentTarget.value)} />
				</Labelled>
				<Labelled label={t("bcc")}>
					<Input name="bcc" value={bcc} onChange={(event) => setBcc(event.currentTarget.value)} />
				</Labelled>
			</div>
			<p className={styles.quiet}>{t("addressesHint")}</p>
			<Labelled label={t("subject")}>
				<Input
					maxLength={998}
					name="subject"
					value={subject}
					onChange={(event) => setSubject(event.currentTarget.value)}
				/>
			</Labelled>
			<Labelled label={t("body")}>
				<TextArea
					maxLength={BODY_MAX}
					name="text"
					rows={12}
					value={text}
					onChange={(event) => setText(event.currentTarget.value)}
				/>
			</Labelled>
			<ErrorLine text={action.error} />
			<div className={styles.actions}>
				<Button pending={action.pending} type="submit">
					{t("saveDraft")}
				</Button>
				<Button disabled={action.pending} hierarchy="tertiary" onClick={onCancel}>
					{t("cancel")}
				</Button>
			</div>
		</form>
	);
}
