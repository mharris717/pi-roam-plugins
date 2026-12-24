// The mail account itself, beside what is kept here: its folders searched, a message opened by fetching it.

import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useState } from "react";
import type { Mailbox } from "./bytes.ts";
import type { Overview, ServerRow, ServerSearch } from "./contract.ts";
import type { Start } from "./draft.tsx";
import styles from "./mail.module.css";
import { Message } from "./message.tsx";
import { messages } from "./messages.ts";
import { Choice, Nothing, shortDate, useLoaded } from "./parts.tsx";

const PAGE = 30;

type Shows = "all" | "unread" | "flagged";

export function Account({
	overview,
	read,
	write,
	onReply,
}: {
	readonly overview: Overview;
	readonly read: Mailbox<"read">;
	readonly write: Mailbox<"write">;
	readonly onReply: (start: Start) => void;
}) {
	const { t } = useMessages(messages);
	const folders = useLoaded((context) => write.folders({}, context), "folders");
	const [folder, setFolder] = useState<string>();
	const [typed, setTyped] = useState("");
	const [query, setQuery] = useState("");
	const [shows, setShows] = useState<Shows>("all");
	// Rises to ask again: after a move, or on pressing Search.
	const [asked, setAsked] = useState(0);
	const [more, setMore] = useState<{ readonly of: string; readonly rows: ServerRow[]; readonly next: string }>();
	const [open, setOpen] = useState<{ readonly row: ServerRow; readonly mail: string }>();
	const action = useAction();
	const inFolder = folder ?? folders.value?.find(({ role }) => role === "inbox")?.id;
	const search: Omit<ServerSearch, "after"> = {
		limit: PAGE,
		...(folder === undefined ? {} : { folder }),
		...(query === "" ? {} : { query }),
		...(shows === "all" ? {} : shows === "unread" ? { unread: true } : { flagged: true }),
	};
	const key = JSON.stringify([search, asked]);
	const found = useLoaded((context) => write.search(search, context), key);
	const later = more?.of === key ? more : undefined;
	const rows = [...(found.value?.rows ?? []), ...(later?.rows ?? [])];
	const next = later?.next ?? found.value?.next ?? "";

	const submit = (event: FormEvent) => {
		event.preventDefault();
		setQuery(typed.trim());
		setAsked((now) => now + 1);
	};
	const pick = async (row: ServerRow) => {
		const result = await action.run((context) => write.fetchMail({ ref: row.ref }, context));
		if (result.kind === "done") setOpen({ row, mail: result.value.mail });
	};
	const loadMore = async () => {
		const result = await action.run((context) => write.search({ ...search, after: next }, context));
		if (result.kind !== "done") return;
		setMore({ of: key, rows: [...(later?.rows ?? []), ...result.value.rows], next: result.value.next });
	};

	return (
		<div className={styles.inbox} data-mail-account="" data-open={open === undefined ? undefined : ""}>
			<div className={styles.listPane}>
				<form className={styles.tools} onSubmit={submit}>
					<Choice
						aria-label={t("folder")}
						disabled={folders.value === undefined}
						name="folder"
						options={(folders.value ?? []).map(({ id, name }) => ({ value: id, label: name }))}
						value={inFolder ?? ""}
						onChange={(next) => {
							setFolder(next);
							setOpen(undefined);
						}}
					/>
					<Choice
						aria-label={t("showWhich")}
						options={[
							{ value: "all", label: t("all") },
							{ value: "unread", label: t("unread") },
							{ value: "flagged", label: t("flagged") },
						]}
						value={shows}
						onChange={setShows}
					/>
					<Input
						aria-label={t("searchAccount")}
						className={styles.search}
						maxLength={200}
						name="search"
						placeholder={t("searchAccount")}
						value={typed}
						onChange={(event) => setTyped(event.currentTarget.value)}
					/>
					<Button data-mail-search="" hierarchy="secondary" type="submit">
						{t("searchButton")}
					</Button>
				</form>
				<ErrorLine text={action.error ?? found.error ?? folders.error} />
				{found.value === undefined && found.error === undefined && <p className={styles.quiet}>{t("loading")}</p>}
				{found.value !== undefined && rows.length === 0 && next === "" && <Nothing title={t("nothingFound")} />}
				<ul className={styles.list}>
					{rows.map((row) => (
						<li key={row.ref}>
							<button
								aria-current={open?.row.ref === row.ref ? "true" : undefined}
								className={styles.row}
								data-mail-ref={row.ref}
								data-status={row.unread ? "new" : undefined}
								disabled={action.pending}
								type="button"
								onClick={() => void pick(row)}
							>
								<span className={styles.rowTop}>
									<span className={styles.sender}>{row.from.name || row.from.address}</span>
									<span className={styles.quiet}>{shortDate(row.receivedAt)}</span>
								</span>
								<span className={styles.rowSubject}>{row.subject === "" ? t("noSubject") : row.subject}</span>
								<span className={styles.quiet}>
									{[
										t(row.unread ? "unread" : "wasRead"),
										...(row.flagged ? [t("flagged")] : []),
										...(row.mail === null ? [] : [t("keptHere")]),
									].join(" · ")}
								</span>
							</button>
						</li>
					))}
				</ul>
				{next !== "" && (
					<Button hierarchy="tertiary" pending={action.pending} onClick={() => void loadMore()}>
						{t("loadMore")}
					</Button>
				)}
			</div>
			<div className={styles.messagePane}>
				{open === undefined ? (
					<Nothing hint={t("fetchHint")} title={t("pickMessage")} />
				) : (
					<>
						<div className={styles.back}>
							<Button hierarchy="tertiary" onClick={() => setOpen(undefined)}>
								{t("back")}
							</Button>
						</div>
						<Message
							key={open.mail}
							inAccount={open.row}
							mail={open.mail}
							read={read}
							revision={overview.revision}
							write={write}
							onFiled={() => setAsked((now) => now + 1)}
							onGone={() => setOpen(undefined)}
							onReply={onReply}
						/>
					</>
				)}
			</div>
		</div>
	);
}
