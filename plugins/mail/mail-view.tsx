// The mailbox's view: its inbox, the mail account itself and its outbox, and the composer over either.

import { Button, SegmentedControl } from "@earendil-works/elanor-react";
import { type ThingViewProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { Account } from "./account-view.tsx";
import type { MailboxKind } from "./contract.ts";
import { Compose, type Start } from "./draft.tsx";
import { Inbox } from "./inbox.tsx";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { Outbox } from "./outbox.tsx";

/** What the view reads: its registration's `read` (`web.tsx`). */
export const MAIL_READ = ["overview"] as const;

export function MailView({ held }: ThingViewProps<typeof MailboxKind, typeof MAIL_READ>) {
	const { t } = useMessages(messages);
	const { overview } = held.data;
	const { read, write, approve } = held.can;
	const [tab, setTab] = useState<"inbox" | "account" | "outbox">("inbox");
	const [composing, setComposing] = useState<Start>();
	if (read === undefined) return null;
	// Searching the whole account takes more than reading what is kept here.
	const account = overview.inbound ? write : undefined;
	return (
		<div className={styles.view} data-mail-view="">
			<div className={styles.bar}>
				<SegmentedControl.Root
					aria-label={t("mailbox")}
					density="compact"
					value={[tab]}
					onValueChange={([next]) => {
						if (next !== "inbox" && next !== "account" && next !== "outbox") return;
						setTab(next);
						setComposing(undefined);
					}}
				>
					<SegmentedControl.Item value="inbox">{t("tabInbox")}</SegmentedControl.Item>
					{account !== undefined && (
						<SegmentedControl.Item value="account">{t("tabAccount")}</SegmentedControl.Item>
					)}
					<SegmentedControl.Item value="outbox">{t("tabOutbox", overview.waitingDrafts)}</SegmentedControl.Item>
				</SegmentedControl.Root>
				{write !== undefined && composing === undefined && (
					<Button data-mail-new="" hierarchy="secondary" onClick={() => setComposing({})}>
						{t("compose")}
					</Button>
				)}
			</div>
			{composing !== undefined && write !== undefined ? (
				<Compose
					start={composing}
					write={write}
					onCancel={() => setComposing(undefined)}
					onDone={() => {
						setComposing(undefined);
						setTab("outbox");
					}}
				/>
			) : tab === "account" && account !== undefined ? (
				<Account overview={overview} read={read} write={account} onReply={setComposing} />
			) : tab !== "outbox" ? (
				<Inbox overview={overview} read={read} write={write} onReply={setComposing} />
			) : (
				<Outbox approve={approve} overview={overview} read={read} write={write} onEdit={setComposing} />
			)}
		</div>
	);
}
