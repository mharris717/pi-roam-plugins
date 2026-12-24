// The vault's view: connecting it while it isn't, then its state and folders over a search of its entries, an entry of
// its own (`entry-detail.tsx`) and the form for a new one (`new-entry.tsx`).

import { Button, Stack, Text } from "@earendil-works/elanor-react";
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
import { AuditList } from "./audit-list.tsx";
import { ConnectForm } from "./connect-form.tsx";
import {
	type EntrySummary,
	messages,
	SEARCH_LIMIT,
	type SearchResult,
	type VaultHealth,
	type VaultKind,
	type VaultOverview,
} from "./contract.ts";
import { EntryDetails } from "./entry-detail.tsx";
import { KeepassIcon } from "./icon.tsx";
import styles from "./keepass.module.css";
import { NewEntry } from "./new-entry.tsx";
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
		const edit = held.can.configure;
		return (
			<div className={styles.view} data-keepass="disconnected">
				<Stack align="stretch" gap="medium">
					<KeepassIcon size={28} />
					<Text>{edit === undefined ? t("notConnectedReader") : t("notConnected")}</Text>
					{edit === undefined ? null : (
						<>
							<Text className={styles.muted}>{t("connectNote")}</Text>
							<ConnectForm edit={edit} />
						</>
					)}
				</Stack>
			</div>
		);
	}
	return <Connected held={held} onQuery={setQuery} query={query} route={route} />;
}

function Connected({
	held,
	route,
	query,
	onQuery,
}: Pick<Props, "held" | "route"> & { readonly query: string; readonly onQuery: (query: string) => void }) {
	const { t } = useMessages(messages);
	const { source } = held.data.connection;
	const [folder, setFolder] = useState("");
	const [panel, setPanel] = useState<"list" | "new" | "audit">("list");
	const { overview, health, reload } = useVaultState(held);
	const readOnly = overview?.readOnly ?? true;
	const { use } = held.can;
	const write = readOnly ? undefined : held.can.write;
	if (route.value !== undefined) {
		return (
			<div className={styles.view} data-keepass="entry">
				<EntryDetails
					held={held}
					key={route.value}
					onBack={() => route.go(undefined)}
					readOnly={readOnly}
					target={route.value}
				/>
			</div>
		);
	}
	return (
		<div className={styles.view} data-keepass="list">
			<Stack align="stretch" gap="small">
				<div className={styles.header}>
					<div className={styles.state} data-keepass-health={health}>
						<Text>
							{overview === undefined ? "" : t("vaultSummary", overview.name, overview.entries, overview.codes)}
						</Text>
						<span className={styles.badges}>
							{health === undefined ? null : (
								<span className={health === "down" ? styles.expired : styles.badge}>{t(HEALTH[health])}</span>
							)}
							{overview?.readOnly === true ? <span className={styles.badge}>{t("readOnlyVault")}</span> : null}
						</span>
					</div>
					{source?.kind === "http" && source.webUrl !== undefined ? (
						<a
							className={styles.link}
							data-keepass-web
							href={source.webUrl}
							rel="noopener noreferrer"
							target="_blank"
						>
							{t("openWeb")}
						</a>
					) : null}
					{use === undefined || panel !== "list" ? null : (
						<Button
							data-keepass-audit-open
							density="compact"
							hierarchy="tertiary"
							onClick={() => setPanel("audit")}
						>
							{t("auditAction")}
						</Button>
					)}
					{write === undefined || panel !== "list" ? null : (
						<Button data-keepass-add density="compact" hierarchy="secondary" onClick={() => setPanel("new")}>
							{t("newAction")}
						</Button>
					)}
				</div>
				{panel === "new" && write !== undefined ? (
					<NewEntry
						onCancel={() => setPanel("list")}
						onMade={(target) => {
							setPanel("list");
							reload();
							route.go(target);
						}}
						write={write}
					/>
				) : panel === "audit" && use !== undefined ? (
					<AuditList onClose={() => setPanel("list")} onOpen={(uuid) => route.go(uuid)} use={use} />
				) : (
					<>
						<Folders folders={overview?.folders ?? []} onPick={setFolder} picked={folder} />
						<Entries
							folder={folder}
							held={held}
							onOpen={(entry) => route.go(entry.uuid)}
							onQuery={onQuery}
							query={query}
						/>
					</>
				)}
			</Stack>
		</div>
	);
}

const HEALTH = { answering: "healthAnswering", down: "healthDown", local: "healthLocal" } as const;

/** What the vault holds and whether its server answers, asked when the view opens and by `reload`. */
function useVaultState(held: Props["held"]) {
	const { overlap: ask } = useAction(held);
	const { overlap: probe } = useAction(held);
	const read = held.can.read;
	const [asked, setAsked] = useState(0);
	const [overview, setOverview] = useState<VaultOverview>();
	const [health, setHealth] = useState<VaultHealth>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `asked` asks again.
	useEffect(() => {
		if (read === undefined) return;
		let current = true;
		// A failure shows under the search, which meets it too.
		void ask((ctx) => read.overview(ctx)).then((result) => {
			if (current && result.kind === "done") setOverview(result.value);
		});
		void probe((ctx) => read.health(ctx)).then((result) => {
			if (current && result.kind === "done") setHealth(result.value);
		});
		return () => {
			current = false;
		};
	}, [ask, asked, probe, read]);
	return { overview, health, reload: () => setAsked((before) => before + 1) };
}

/** The top folders with their counts; picking one narrows the list to it, picking it again widens it. */
function Folders({
	folders,
	picked,
	onPick,
}: {
	readonly folders: VaultOverview["folders"];
	readonly picked: string;
	readonly onPick: (folder: string) => void;
}) {
	const { t } = useMessages(messages);
	if (folders.length === 0) return null;
	return (
		<fieldset className={styles.folders} data-keepass-folders>
			<Button
				aria-pressed={picked === ""}
				density="compact"
				hierarchy={picked === "" ? "secondary" : "tertiary"}
				onClick={() => onPick("")}
			>
				{t("allFolders")}
			</Button>
			{folders.map(({ name, entries }) => (
				<Button
					aria-pressed={picked === name}
					data-keepass-folder={name}
					density="compact"
					disabled={entries === 0}
					hierarchy={picked === name ? "secondary" : "tertiary"}
					key={name}
					onClick={() => onPick(picked === name ? "" : name)}
				>
					{`${name} ${entries}`}
				</Button>
			))}
		</fieldset>
	);
}

function Entries({
	held,
	folder,
	query,
	onQuery,
	onOpen,
}: {
	readonly held: Props["held"];
	/** The top folder to stay in, `""` for all. */
	readonly folder: string;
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
				const result = await overlap((ctx) =>
					read.search({ query: query.trim(), ...(folder === "" ? {} : { path: folder }) }, ctx),
				);
				if (current) setFound(result.kind === "done" ? result.value : undefined);
			},
			query === "" ? 0 : SEARCH_WAIT_MS,
		);
		return () => {
			current = false;
			clearTimeout(waiting);
		};
	}, [folder, overlap, query, read]);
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
