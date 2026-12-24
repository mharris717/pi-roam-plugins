// What a message's row in the mail account can be given: read or not, a flag, another folder.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Mailbox } from "./bytes.ts";
import type { ServerFolder } from "./contract.ts";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { Choice } from "./parts.tsx";

/** How the message is marked in the account; what is left out is not known. */
export type Marks = { readonly unread?: boolean; readonly flagged?: boolean };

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
	// Anyone may mark it in the account meanwhile, so what isn't known offers both ways.
	const [marks, setMarks] = useState<Marks>(known ?? {});
	const [folders, setFolders] = useState<readonly ServerFolder[]>();
	const [notice, setNotice] = useState<string>();
	const mark = async (change: { readonly read?: boolean; readonly flagged?: boolean }) => {
		setNotice(undefined);
		const result = await action.run((context) => write.flag({ refs: [mailRef], ...change }, context));
		if (result.kind !== "done") return;
		setMarks((now) => ({
			...now,
			...(change.read === undefined ? {} : { unread: !change.read }),
			...(change.flagged === undefined ? {} : { flagged: change.flagged }),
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
	const offered = [
		...(marks.unread === false ? [] : [{ text: "markRead", change: { read: true } } as const]),
		...(marks.unread === true ? [] : [{ text: "markUnread", change: { read: false } } as const]),
		...(marks.flagged === true ? [] : [{ text: "flag", change: { flagged: true } } as const]),
		...(marks.flagged === false ? [] : [{ text: "unflag", change: { flagged: false } } as const]),
	];
	return (
		<section aria-label={t("inAccount")} className={styles.files} data-mail-filing="">
			<h3 className={styles.label}>{t("inAccount")}</h3>
			<div className={styles.actions}>
				{offered.map(({ text, change }) => (
					<Button key={text} disabled={action.pending} hierarchy="secondary" onClick={() => void mark(change)}>
						{t(text)}
					</Button>
				))}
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
