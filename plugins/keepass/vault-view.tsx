// The vault's view: connecting it while it isn't, then searching its entries and opening one (`entry-detail.tsx`).

import { Stack, Text } from "@earendil-works/elanor-react";
import {
	ChoiceRow,
	ErrorLine,
	RowList,
	RowNote,
	SearchField,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { ConnectForm } from "./connect-form.tsx";
import { type EntrySummary, messages, SEARCH_LIMIT, type SearchResult, type VaultKind } from "./contract.ts";
import { EntryDetails } from "./entry-detail.tsx";
import { KeepassIcon } from "./icon.tsx";
import styles from "./keepass.module.css";
import type { OpenEntry } from "./vault-route.ts";

export const VAULT_READ = ["connection"] as const;

/** Typing waits this long before it searches: every search opens the vault. */
const SEARCH_WAIT_MS = 250;

type Props = ThingViewProps<typeof VaultKind, typeof VAULT_READ, OpenEntry>;

export function VaultScreen({ held, route }: Props) {
	const { connection } = held.data;
	const { t } = useMessages(messages);
	const [query, setQuery] = useState("");
	if (!connection.connected) {
		const edit = held.can.edit;
		return (
			<div className={styles.view} data-keepass="disconnected">
				<Stack align="stretch" gap="medium">
					<KeepassIcon size={28} />
					<Text>{edit === undefined ? t("notConnectedReader") : t("notConnected")}</Text>
					{edit === undefined ? null : (
						<>
							<Text className={styles.muted}>{t("connectNote")}</Text>
							<ConnectForm edit={edit} url={connection.url} />
						</>
					)}
				</Stack>
			</div>
		);
	}
	return (
		<div className={styles.view} data-keepass={route.value === undefined ? "list" : "entry"}>
			{route.value === undefined ? (
				<Entries held={held} onOpen={(entry) => route.go(entry.uuid)} onQuery={setQuery} query={query} />
			) : (
				<EntryDetails held={held} key={route.value} onBack={() => route.go(undefined)} target={route.value} />
			)}
		</div>
	);
}

function Entries({
	held,
	query,
	onQuery,
	onOpen,
}: {
	readonly held: Props["held"];
	readonly query: string;
	readonly onQuery: (query: string) => void;
	readonly onOpen: (entry: EntrySummary) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { overlap } = action;
	const read = held.can.read;
	const [found, setFound] = useState<SearchResult>();
	useEffect(() => {
		if (read === undefined) return;
		// Only the latest search's answer shows.
		let current = true;
		const waiting = setTimeout(
			async () => {
				const result = await overlap((ctx) => read.search({ query: query.trim() }, ctx));
				if (current) setFound(result.kind === "done" ? result.value : undefined);
			},
			query === "" ? 0 : SEARCH_WAIT_MS,
		);
		return () => {
			current = false;
			clearTimeout(waiting);
		};
	}, [overlap, query, read]);
	return (
		<Stack align="stretch" gap="small">
			<SearchField onChange={onQuery} placeholder={t("searchPlaceholder")} value={query} />
			<ErrorLine text={action.error} />
			{found === undefined ? (
				action.error === undefined ? (
					<RowNote>{t("searching")}</RowNote>
				) : null
			) : found.entries.length === 0 ? (
				<RowNote>{t("noResults")}</RowNote>
			) : (
				<RowList data={{ "data-keepass-entries": "" }}>
					{found.entries.map((entry) => (
						<ChoiceRow
							data={{ "data-keepass-entry": entry.path }}
							description={[entry.path, entry.username].filter((part) => part !== "").join(" · ")}
							end={<Badges entry={entry} />}
							Icon={undefined}
							key={entry.uuid}
							name={entry.title || entry.path}
							onChoose={() => onOpen(entry)}
						/>
					))}
				</RowList>
			)}
			{found?.more === true ? <RowNote>{t("moreResults", SEARCH_LIMIT)}</RowNote> : null}
		</Stack>
	);
}

function Badges({ entry }: { readonly entry: EntrySummary }) {
	const { t } = useMessages(messages);
	const isKey = entry.kind === "ssh_key" || entry.kind === "tls_cert";
	return (
		<span className={styles.badges}>
			{entry.expired ? <span className={styles.expired}>{t("badgeExpired")}</span> : null}
			{entry.hasCode ? <span className={styles.badge}>{t("badgeCode")}</span> : null}
			{isKey ? <span className={styles.badge}>{t("badgeKey")}</span> : null}
		</span>
	);
}
