// The inbox: messages by status and search beside the one that is open. In a narrow pane one shows at a time.

import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type DragEvent, useDeferredValue, useRef, useState } from "react";
import { importFile, type Mailbox } from "./bytes.ts";
import { MAIL_STATUSES, type MailRow, type MailStatus, MESSAGE_BYTES_MAX, type Overview } from "./contract.ts";
import type { Start } from "./draft.tsx";
import styles from "./mail.module.css";
import { Message, STATUS_TEXT } from "./message.tsx";
import { messages } from "./messages.ts";
import { Choice, fullDate, Nothing, shortDate, useLoaded } from "./parts.tsx";

const PAGE = 30;

export function Inbox({
	overview,
	read,
	write,
	onReply,
}: {
	readonly overview: Overview;
	readonly read: Mailbox<"read">;
	readonly write: Mailbox<"write"> | undefined;
	readonly onReply: (start: Start) => void;
}) {
	const { t } = useMessages(messages);
	const [status, setStatus] = useState<MailStatus | "all">("all");
	const [typed, setTyped] = useState("");
	const query = useDeferredValue(typed.trim());
	const [pages, setPages] = useState(1);
	const [open, setOpen] = useState<string>();
	const [notice, setNotice] = useState<string>();
	const [refused, setRefused] = useState<readonly string[]>([]);
	const [dropping, setDropping] = useState(false);
	const picker = useRef<HTMLInputElement>(null);
	const action = useAction();

	const { value, error } = useLoaded(
		async (context) => {
			const rows: MailRow[] = [];
			for (let page = 0; page < pages; page += 1) {
				const after = rows.at(-1)?.id;
				const next = await read.list(
					{
						limit: PAGE,
						...(status === "all" ? {} : { status }),
						...(query === "" ? {} : { query }),
						...(after === undefined ? {} : { after }),
					},
					context,
				);
				rows.push(...next.rows);
				if (!next.more) return { rows, more: false };
			}
			return { rows, more: true };
		},
		JSON.stringify([overview.revision, status, query, pages]),
	);

	const importAll = async (files: readonly File[]) => {
		if (write === undefined || files.length === 0) return;
		setNotice(undefined);
		setRefused([]);
		let added = 0;
		let known = 0;
		const failed: string[] = [];
		// One at a time, so that a file that is refused does not hold back the ones after it.
		for (const file of files) {
			if (file.size > MESSAGE_BYTES_MAX) {
				failed.push(t("notImported", file.name, t("tooLarge")));
				continue;
			}
			const result = await action.run((context) => importFile(write, file, context));
			if (result.kind === "busy") return;
			if (result.kind === "failed") failed.push(t("notImported", file.name, result.error));
			else if (result.value) known += 1;
			else added += 1;
		}
		setRefused(failed);
		if (added + known > 0) setNotice(t("imported", added, known));
	};
	const check = async () => {
		if (write === undefined) return;
		setNotice(undefined);
		setRefused([]);
		const result = await action.run((context) => write.checkMail({}, context));
		if (result.kind === "done") setNotice(t("checkedMail", result.value.added));
	};
	const pick = (next: MailStatus | "all") => {
		setStatus(next);
		setPages(1);
	};
	const drop = (event: DragEvent) => {
		event.preventDefault();
		setDropping(false);
		void importAll([...event.dataTransfer.files]);
	};

	const total = MAIL_STATUSES.reduce((sum, one) => sum + overview.counts[one], 0);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a drop is a shortcut; the Import button does the same.
		<div
			className={styles.inbox}
			data-dropping={dropping || undefined}
			data-open={open === undefined ? undefined : ""}
			onDragLeave={() => setDropping(false)}
			onDragOver={(event) => {
				if (write === undefined || !event.dataTransfer.types.includes("Files")) return;
				event.preventDefault();
				setDropping(true);
			}}
			onDrop={drop}
		>
			<div className={styles.listPane}>
				<div className={styles.tools}>
					<Choice
						aria-label={t("statusLabel")}
						options={[
							{ value: "all" as const, label: `${t("all")} (${total})` },
							...MAIL_STATUSES.map((one) => ({
								value: one,
								label: `${t(STATUS_TEXT[one])} (${overview.counts[one]})`,
							})),
						]}
						value={status}
						onChange={pick}
					/>
					<Input
						aria-label={t("search")}
						className={styles.search}
						placeholder={t("search")}
						value={typed}
						onChange={(event) => {
							setTyped(event.currentTarget.value);
							setPages(1);
						}}
					/>
				</div>
				{write !== undefined && (
					<div className={styles.tools}>
						<input
							ref={picker}
							accept=".eml,message/rfc822"
							aria-label={t("importEml")}
							data-mail-files=""
							hidden
							multiple
							type="file"
							onChange={(event) => {
								const files = [...(event.currentTarget.files ?? [])];
								event.currentTarget.value = "";
								void importAll(files);
							}}
						/>
						<Button hierarchy="secondary" pending={action.pending} onClick={() => picker.current?.click()}>
							{t("importEml")}
						</Button>
						{overview.inbound && (
							<Button
								data-mail-check=""
								hierarchy="secondary"
								pending={action.pending}
								onClick={() => void check()}
							>
								{t("checkMail")}
							</Button>
						)}
					</div>
				)}
				{notice !== undefined && <output className={styles.quiet}>{notice}</output>}
				{refused.map((line) => (
					<ErrorLine key={line} text={line} />
				))}
				{refused.length === 0 && <ErrorLine text={action.error ?? error} />}
				{overview.inbound && action.error === undefined && overview.checkError !== "" && (
					<ErrorLine text={t("connectionFailed", overview.checkError)} />
				)}
				{overview.inbound && overview.paused && <p className={styles.warning}>{t("checksPaused")}</p>}
				{overview.inbound && overview.checkedAt > 0 && (
					<p className={styles.quiet}>{t("lastChecked", fullDate(overview.checkedAt))}</p>
				)}
				{value === undefined ? null : value.rows.length === 0 ? (
					<Nothing title={t("empty")} {...(total === 0 ? { hint: t("emptyHint") } : {})} />
				) : (
					<ul className={styles.list}>
						{value.rows.map((row) => (
							<li key={row.id}>
								<button
									aria-current={open === row.id ? "true" : undefined}
									className={styles.row}
									data-mail-row={row.id}
									data-status={row.status}
									type="button"
									onClick={() => setOpen(row.id)}
								>
									<span className={styles.rowTop}>
										<span className={styles.sender}>{row.from.name || row.from.address}</span>
										<span className={styles.quiet}>{shortDate(row.receivedAt)}</span>
									</span>
									<span className={styles.rowSubject}>
										{row.subject === "" ? t("noSubject") : row.subject}
									</span>
									<span className={styles.snippet}>{row.note === "" ? row.snippet : row.note}</span>
									<span className={styles.quiet}>
										{t(STATUS_TEXT[row.status])}
										{row.attachments > 0 ? ` · ${t("files", row.attachments)}` : ""}
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
				{value?.more === true && (
					<Button hierarchy="tertiary" onClick={() => setPages((now) => now + 1)}>
						{t("loadMore")}
					</Button>
				)}
			</div>
			<div className={styles.messagePane}>
				{open === undefined ? (
					<Nothing title={t("pickMessage")} />
				) : (
					<>
						<div className={styles.back}>
							<Button hierarchy="tertiary" onClick={() => setOpen(undefined)}>
								{t("back")}
							</Button>
						</div>
						<Message
							key={open}
							mail={open}
							read={read}
							revision={overview.revision}
							write={write}
							onGone={() => setOpen(undefined)}
							onReply={onReply}
						/>
					</>
				)}
			</div>
		</div>
	);
}
