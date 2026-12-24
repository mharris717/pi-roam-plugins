// What a message's row in the mail account can be given: read or not, a flag, another folder.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Mailbox } from "./bytes.ts";
import type { ServerFolder } from "./contract.ts";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { Choice } from "./parts.tsx";

/** How the message is marked in the account, where that is known. */
export type Marks = { readonly unread: boolean; readonly flagged: boolean };

export function Filing({
	mailRef,
	known,
	write,
	onFiled,
}: {
	readonly mailRef: string;
	readonly known: Marks | undefined;
	readonly write: Mailbox<"write">;
	readonly onFiled: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	// Mail fetched by a check is as the check left it: unread and without a flag, unless someone marked it since.
	const [marks, setMarks] = useState<Marks>(known ?? { unread: true, flagged: false });
	const [folders, setFolders] = useState<readonly ServerFolder[]>();
	const [notice, setNotice] = useState<string>();
	const mark = async (change: { readonly read?: boolean; readonly flagged?: boolean }) => {
		setNotice(undefined);
		const result = await action.run((context) => write.flag({ refs: [mailRef], ...change }, context));
		if (result.kind !== "done") return;
		setMarks((now) => ({
			unread: change.read === undefined ? now.unread : !change.read,
			flagged: change.flagged ?? now.flagged,
		}));
		onFiled();
	};
	const choose = async () => {
		setNotice(undefined);
		const result = await action.run((context) => write.folders({}, context));
		if (result.kind === "done") setFolders(result.value);
	};
	const move = async (folder: string) => {
		const result = await action.run((context) => write.moveMail({ refs: [mailRef], folder }, context));
		if (result.kind !== "done") return;
		setNotice(t("movedTo", folders?.find(({ id }) => id === folder)?.name ?? folder));
		setFolders(undefined);
		onFiled();
	};
	return (
		<section aria-label={t("inAccount")} className={styles.files} data-mail-filing="">
			<h3 className={styles.label}>{t("inAccount")}</h3>
			<div className={styles.actions}>
				<Button disabled={action.pending} hierarchy="secondary" onClick={() => void mark({ read: marks.unread })}>
					{t(marks.unread ? "markRead" : "markUnread")}
				</Button>
				<Button
					disabled={action.pending}
					hierarchy="secondary"
					onClick={() => void mark({ flagged: !marks.flagged })}
				>
					{t(marks.flagged ? "unflag" : "flag")}
				</Button>
				{folders === undefined ? (
					<Button data-mail-move="" disabled={action.pending} hierarchy="secondary" onClick={() => void choose()}>
						{t("moveTo")}
					</Button>
				) : (
					<Choice
						aria-label={t("moveTo")}
						disabled={action.pending}
						name="moveTo"
						options={[
							{ value: "", label: t("moveTo") },
							...folders.map(({ id, name }) => ({ value: id, label: name })),
						]}
						value=""
						onChange={(folder) => {
							if (folder !== "") void move(folder);
						}}
					/>
				)}
			</div>
			{notice !== undefined && <output className={styles.quiet}>{notice}</output>}
			<ErrorLine text={action.error} />
		</section>
	);
}
