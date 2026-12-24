// The vault's Settings part: where it is reached, a test of the saved password, and connecting anew. Only an Admin of
// the vault gets the controls.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { ConnectForm } from "./connect-form.tsx";
import { messages, type VaultKind, type VaultOverview, type VaultSource } from "./contract.ts";

export const SETTINGS_READ = ["connection"] as const;

export function VaultSettings({ held, readOnly }: ThingSettingsProps<typeof VaultKind, typeof SETTINGS_READ>) {
	const { connection } = held.data;
	const edit = readOnly ? undefined : held.can.configure;
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [changing, setChanging] = useState(false);
	const [overview, setOverview] = useState<VaultOverview>();

	if (!connection.connected) {
		return edit === undefined ? (
			<Stack align="stretch" gap="medium">
				<SourceRows source={connection.source} />
				<RowNote>{t("notConnectedReader")}</RowNote>
			</Stack>
		) : (
			<Stack align="stretch" gap="medium">
				<SourceRows source={connection.source} />
				<RowNote>{t("connectNote")}</RowNote>
				<ConnectForm edit={edit} onConnected={setOverview} />
			</Stack>
		);
	}
	const check = async () => {
		setOverview(undefined);
		const result = await action.run((ctx) => held.can.read!.overview(ctx));
		if (result.kind === "done") setOverview(result.value);
	};
	return (
		<Stack align="stretch" data-keepass-settings gap="medium">
			<SourceRows source={connection.source} />
			{overview === undefined ? null : (
				<RowNote data={{ "data-keepass-overview": "" }}>
					{t("vaultSummary", overview.name, overview.entries, overview.codes)}
				</RowNote>
			)}
			{edit === undefined ? null : changing ? (
				<ConnectForm
					edit={edit}
					onCancel={() => setChanging(false)}
					onConnected={(found) => {
						setOverview(found);
						setChanging(false);
					}}
				/>
			) : (
				<Stack direction="row" gap="small" wrap="wrap">
					<Button data-keepass-check hierarchy="secondary" onClick={() => void check()} pending={action.pending}>
						{t("checkAction")}
					</Button>
					<Button disabled={action.pending} hierarchy="tertiary" onClick={() => setChanging(true)}>
						{t("connectAgain")}
					</Button>
					<Button
						data-keepass-disconnect
						disabled={action.pending}
						hierarchy="tertiary"
						onClick={() => {
							setOverview(undefined);
							void action.run((ctx) => edit.disconnect(ctx));
						}}
						semantic="negative"
					>
						{t("disconnectAction")}
					</Button>
				</Stack>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** How the vault is reached, as values. */
function SourceRows({ source }: { readonly source: VaultSource | null }) {
	const { t } = useMessages(messages);
	if (source === null) return null;
	return (
		<RowList data={{ "data-keepass-source": source.kind }}>
			{source.kind === "http" ? (
				<>
					<ValueRow label={t("connectedTo")} value={source.url} />
					{source.webUrl === undefined ? null : <ValueRow label={t("webUrlShown")} value={source.webUrl} />}
				</>
			) : (
				<>
					<ValueRow label={t("commandLabel")} value={source.command} />
					<ValueRow label={t("vaultLabel")} value={source.vault} />
					{source.keyFile === undefined ? null : <ValueRow label={t("keyFileShown")} value={source.keyFile} />}
				</>
			)}
		</RowList>
	);
}
