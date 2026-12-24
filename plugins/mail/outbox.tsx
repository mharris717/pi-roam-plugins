// The outbox: what waits for a person's yes, whole, and what became of the rest.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Mailbox } from "./bytes.ts";
import type { DraftRow, Overview } from "./contract.ts";
import { ChangedDraft, DraftText, type Start, useSeen } from "./draft.tsx";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { Nothing, StateChip, shortDate, useLoaded } from "./parts.tsx";

const PAGE = 20;

/** Whether a draft in `state` can still be sent or changed. */
export function isOpen(state: DraftRow["state"]): boolean {
	return state === "draft" || state === "failed" || state === "unknown";
}

export function Outbox({
	overview,
	read,
	write,
	approve,
	onEdit,
}: {
	readonly overview: Overview;
	readonly read: Mailbox<"read">;
	readonly write: Mailbox<"write"> | undefined;
	readonly approve: Mailbox<"approve"> | undefined;
	readonly onEdit: (start: Start) => void;
}) {
	const { t } = useMessages(messages);
	const [pages, setPages] = useState(1);
	const { value, error } = useLoaded(
		async (context) => {
			const rows: DraftRow[] = [];
			for (let page = 0; page < pages; page += 1) {
				const after = rows.at(-1)?.id;
				const next = await read.drafts({ limit: PAGE, ...(after === undefined ? {} : { after }) }, context);
				rows.push(...next.rows);
				if (!next.more) return { rows, more: false };
			}
			return { rows, more: true };
		},
		JSON.stringify([overview.revision, pages]),
	);
	const maySend = overview.outbound && overview.sending;
	return (
		<div className={styles.outbox}>
			<ErrorLine text={error} />
			{!overview.outbound && <p className={styles.quiet}>{t("noOutbound")}</p>}
			{overview.outbound && !overview.sending && <p className={styles.quiet}>{t("sendingOff")}</p>}
			{maySend && write !== undefined && approve === undefined && (
				<p className={styles.quiet}>{t("mayNotApprove")}</p>
			)}
			{value?.rows.length === 0 && <Nothing hint={t("outboxEmptyHint")} title={t("outboxEmpty")} />}
			{value?.rows.map((draft) => (
				<Outbound
					key={draft.id}
					approve={approve}
					maySend={maySend}
					draft={draft}
					overview={overview}
					write={write}
					onEdit={onEdit}
				/>
			))}
			{value?.more === true && (
				<Button hierarchy="tertiary" onClick={() => setPages((now) => now + 1)}>
					{t("loadMore")}
				</Button>
			)}
		</div>
	);
}

/** One outbound message: open ones whole with their actions, closed ones folded to a line and what the server refused. */
function Outbound({
	draft,
	overview,
	write,
	approve,
	maySend,
	onEdit,
}: {
	readonly draft: DraftRow;
	readonly overview: Overview;
	readonly write: Mailbox<"write"> | undefined;
	readonly approve: Mailbox<"approve"> | undefined;
	readonly maySend: boolean;
	readonly onEdit: (start: Start) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [saved, setSaved] = useState(false);
	const {
		seen: { draft: read, from } = { draft, from: overview.from },
		changed,
		showNew,
	} = useSeen(draft, overview.from);
	const { id, state } = draft;
	const { revision } = read;
	const [agent, human] =
		draft.revision === 1 ? (["byAgent", "byPerson"] as const) : (["changedByAgent", "changedByPerson"] as const);
	const who = t(draft.by === "agent" ? agent : human);
	const top = (
		<span className={styles.rowTop}>
			<StateChip state={state} />
			<span className={styles.quiet}>{t("by", who, shortDate(draft.updatedAt))}</span>
		</span>
	);
	const remove = write !== undefined && state !== "sending" && (
		<Button
			hierarchy="tertiary"
			pending={action.pending}
			semantic="negative"
			onClick={() => void action.run((context) => write.removeDraft({ draft: id }, context))}
		>
			{t("deleteDraft")}
		</Button>
	);
	if (!isOpen(state)) {
		return (
			<details className={styles.outbound} data-mail-draft={id}>
				<summary>
					{top}
					<span className={styles.rowSubject}>{draft.subject === "" ? t("noSubject") : draft.subject}</span>
					<span className={styles.snippet}>{draft.to.join(", ")}</span>
					{draft.detail !== "" && (
						<span className={state === "sent" ? styles.warning : styles.snippet}>{draft.detail}</span>
					)}
				</summary>
				<div className={styles.past}>
					<DraftText draft={{ ...draft, detail: "" }} from={{ name: "", address: "" }} />
					<div className={styles.actions}>{remove}</div>
					<ErrorLine text={action.error} />
				</div>
			</details>
		);
	}
	const { inReplyTo } = draft;
	return (
		<section className={styles.outbound} data-mail-draft={id}>
			{top}
			{changed && <ChangedDraft onShow={showNew} />}
			<DraftText draft={read} from={from} />
			<div className={styles.actions}>
				{approve !== undefined && (
					<>
						<Button
							data-mail-send=""
							disabled={!maySend || changed}
							pending={action.pending}
							onClick={() =>
								void action.run((context) => approve.send({ draft: id, revision, from: from.address }, context))
							}
						>
							{t(state === "draft" ? "approveSend" : "sendAgain")}
						</Button>
						<Button
							disabled={action.pending}
							hierarchy="secondary"
							onClick={() =>
								void action.run((context) =>
									approve.reject({ draft: id, revision: draft.revision, why: "" }, context),
								)
							}
						>
							{t("reject")}
						</Button>
					</>
				)}
				{write !== undefined && (
					<Button
						disabled={action.pending || changed}
						hierarchy="secondary"
						onClick={() =>
							onEdit({
								to: draft.to,
								cc: draft.cc,
								bcc: draft.bcc,
								subject: draft.subject,
								text: draft.text,
								draft: { id, revision },
								...(inReplyTo === null ? {} : { inReplyTo }),
							})
						}
					>
						{t("editDraft")}
					</Button>
				)}
				{write !== undefined && overview.inbound && (
					<Button
						data-mail-save-draft=""
						disabled={action.pending || changed}
						hierarchy="tertiary"
						onClick={async () => {
							setSaved(false);
							const result = await action.run((context) => write.saveDraft({ draft: id, revision }, context));
							setSaved(result.kind === "done");
						}}
					>
						{t("saveInAccount")}
					</Button>
				)}
				{remove}
			</div>
			{saved && <output className={styles.quiet}>{t("savedInAccount")}</output>}
			<ErrorLine text={action.error} />
		</section>
	);
}
