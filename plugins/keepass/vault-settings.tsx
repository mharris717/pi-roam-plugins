// The vault's Settings part: where it is served, a test of the saved password, and connecting anew. A reader sees the
// address only.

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
import { messages, type VaultKind, type VaultOverview } from "./contract.ts";

export const SETTINGS_READ = ["connection"] as const;

export function VaultSettings({ held, readOnly }: ThingSettingsProps<typeof VaultKind, typeof SETTINGS_READ>) {
	const { connection } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [changing, setChanging] = useState(false);
	const [overview, setOverview] = useState<VaultOverview>();

	if (!connection.connected) {
		return edit === undefined ? (
			<RowNote>{t("notConnectedReader")}</RowNote>
		) : (
			<Stack align="stretch" gap="medium">
				<RowNote>{t("connectNote")}</RowNote>
				<ConnectForm edit={edit} onConnected={setOverview} url={connection.url} />
			</Stack>
		);
	}
	const check = async () => {
		setOverview(undefined);
		const result = await action.run((ctx) => edit!.check(ctx));
		if (result.kind === "done") setOverview(result.value);
	};
	return (
		<Stack align="stretch" data-keepass-settings gap="medium">
			<RowList>
				<ValueRow label={t("connectedTo")} value={connection.url} />
			</RowList>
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
					url={connection.url}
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
