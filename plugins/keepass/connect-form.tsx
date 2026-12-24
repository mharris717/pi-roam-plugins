// The form that connects a vault with its master password: in its view while it has none, and in Settings to replace it.

import { Button, Field, Form, Input, Stack } from "@earendil-works/elanor-react";
import { type Access, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages, type VaultKind, type VaultOverview } from "./contract.ts";
import styles from "./keepass.module.css";

/** The vault as Connect gives it. */
export type Editing = Access<typeof VaultKind.contract, "configure">;

export function ConnectForm({
	edit,
	onConnected,
	onCancel,
}: {
	readonly edit: Editing;
	readonly onConnected?: (overview: VaultOverview) => void;
	readonly onCancel?: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const [password, setPassword] = useState("");
	const connect = async () => {
		if (action.pending) return;
		const result = await action.run((ctx) => edit.connect({ password }, ctx));
		if (result.kind !== "done") return;
		setPassword("");
		onConnected?.(result.value);
	};
	return (
		<Form
			data-keepass-connect
			onSubmit={(event) => {
				event.preventDefault();
				void connect();
			}}
		>
			<Stack align="stretch" className={styles.form} gap="medium">
				<Field.Root>
					<Field.Label>{t("passwordLabel")}</Field.Label>
					<Input
						autoComplete="new-password"
						data-keepass-password
						disabled={action.pending}
						onValueChange={(next: string) => setPassword(next)}
						type="password"
						value={password}
					/>
				</Field.Root>
				<Stack direction="row" gap="small" wrap="wrap">
					<Button disabled={password === ""} pending={action.pending} type="submit">
						{t("connectAction")}
					</Button>
					{onCancel === undefined ? null : (
						<Button disabled={action.pending} hierarchy="tertiary" onClick={onCancel}>
							{t("cancelAction")}
						</Button>
					)}
				</Stack>
				<ErrorLine text={action.error} />
			</Stack>
		</Form>
	);
}
