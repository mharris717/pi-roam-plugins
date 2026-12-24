// The form of an agent's ask to send (`SendApproval`), in the conversation's card and the Inbox's sheet. It shows the
// draft as the mailbox has it, never the agent's account of it, and sends it through the mailbox's own `send` as the
// person: the request itself gives nobody any right. A draft that changes under the person's eyes is not swapped in:
// they are told, and ask for it (`useSeen`). Once the draft was sent, was rejected or is gone, what is left
// is to close the question.

import { Button, Input } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	type RequestFormProps,
	useAction,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { MailboxKind, type SendApproval } from "./contract.ts";
import { ChangedDraft, DraftText, useSeen } from "./draft.tsx";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { isOpen } from "./outbox.tsx";
import { Labelled, StateChip, useLoaded } from "./parts.tsx";

type Props = RequestFormProps<Static<typeof SendApproval.input>, Static<typeof SendApproval.answer>>;

const READ = ["overview"] as const;

export function ApprovalForm(form: Props) {
	const { input, workspace, canAnswer, refreshing } = form;
	const answering = canAnswer || refreshing;
	const hold = useThing(MailboxKind, workspace, answering ? input.mailbox : undefined, READ);
	if (!answering || hold.kind === "loading") return null;
	if (hold.kind === "failed") return <Closing form={form} error={hold.error} />;
	if (hold.kind === "unavailable") return <Closing form={form} />;
	return <Review form={form} held={hold.held} />;
}

/** What is left without the draft: declining. */
function Closing({ form, error }: { readonly form: Props; readonly error?: string }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.approval}>
			{error === undefined ? <p className={styles.quiet}>{t("mayNotApprove")}</p> : <ErrorLine text={error} />}
			<div className={styles.actions}>
				<Button hierarchy="secondary" pending={form.pending} onClick={() => void form.decline()}>
					{t("decline")}
				</Button>
			</div>
		</div>
	);
}

/** The draft and the person's decision. */
function Review({
	form,
	held,
}: {
	readonly form: Props;
	readonly held: Held<typeof MailboxKind.contract, typeof READ>;
}) {
	const { t } = useMessages(messages);
	const { input, compact, pending } = form;
	const { overview } = held.data;
	const { read, approve } = held.can;
	const action = useAction(held);
	const [why, setWhy] = useState("");
	const { value: draft, error } = useLoaded(
		async (context) => (await read?.readDraft({ draft: input.draft }, context)) ?? null,
		`${input.draft} ${overview.revision}`,
	);
	const { seen, changed, showNew } = useSeen(compact ? undefined : draft, overview.from);
	if (error !== undefined) return <Closing error={error} form={form} />;
	if (draft === undefined) return null;
	if (draft === null || !isOpen(draft.state)) {
		return (
			<div className={styles.approval}>
				{draft === null ? <p className={styles.quiet}>{t("draftGone")}</p> : <StateChip state={draft.state} />}
				{draft?.state !== "sending" && (
					<div className={styles.actions}>
						<Button
							hierarchy="secondary"
							pending={pending}
							onClick={() =>
								void (draft?.state === "sent" ? form.answer({ sent: true }) : form.decline(draft?.detail))
							}
						>
							{t("dismiss")}
						</Button>
					</div>
				)}
			</div>
		);
	}
	if (compact) {
		// A card is no place to read a letter whole, and nobody should send one they have not read.
		return (
			<div className={styles.actions}>
				<Button data-mail-review="" onClick={form.openSheet}>
					{t("reviewDraft")}
				</Button>
			</div>
		);
	}
	if (seen === undefined) return null;
	const send = async () => {
		if (approve === undefined || changed) return;
		const { id, revision } = seen.draft;
		const result = await action.run((context) =>
			approve.send({ draft: id, revision, from: seen.from.address }, context),
		);
		// Not sent, or nobody knows: the question stays, with what the server said.
		if (result.kind === "done" && result.value.state === "sent") await form.answer({ sent: true });
	};
	const reject = async () => {
		if (approve === undefined) return form.decline(why);
		// A no holds for whatever the draft says by now.
		const { id, revision } = draft;
		const result = await action.run((context) => approve.reject({ draft: id, revision, why }, context));
		if (result.kind === "done") await form.decline(why);
	};
	return (
		<div className={styles.approval} data-mail-approval="">
			{draft.state !== "draft" && <StateChip state={draft.state} />}
			{changed ? (
				<ChangedDraft onShow={showNew} />
			) : (
				draft.revision !== input.revision && <p className={styles.warning}>{t("changedSinceAsked")}</p>
			)}
			<DraftText draft={seen.draft} from={seen.from} />
			{!changed && (
				<p className={styles.quiet}>
					{t(approve === undefined ? "mayNotApprove" : overview.sending ? "sendsAsShown" : "sendingOff")}
				</p>
			)}
			<Labelled label={t("rejectWhy")}>
				<Input maxLength={500} name="why" value={why} onChange={(event) => setWhy(event.currentTarget.value)} />
			</Labelled>
			<ErrorLine text={action.error} />
			<div className={styles.actions}>
				{approve !== undefined && (
					<Button
						data-mail-send=""
						disabled={!overview.sending || changed}
						pending={pending || action.pending}
						onClick={() => void send()}
					>
						{t(draft.state === "draft" ? "approveSend" : "sendAgain")}
					</Button>
				)}
				<Button
					data-mail-reject=""
					disabled={pending || action.pending}
					hierarchy="secondary"
					onClick={() => void reject()}
				>
					{t(approve === undefined ? "decline" : "reject")}
				</Button>
			</div>
		</div>
	);
}
