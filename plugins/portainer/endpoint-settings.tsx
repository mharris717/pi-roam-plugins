// The endpoint's Settings part and make form. The API key is typed here and goes to the server once: nothing reads it
// back, so its field starts empty and says whether one is saved.

import { Button } from "@earendil-works/elanor-react";
import {
	CheckRow,
	ConfirmPopover,
	ErrorLine,
	InputRow,
	type MakeProps,
	type MakeState,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { EndpointInput, EndpointKind, Health } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./portainer.module.css";

export const SETTINGS_READ = ["url", "allowInsecureTls", "hasKey", "health"] as const;

type SettingsProps = ThingSettingsProps<typeof EndpointKind, typeof SETTINGS_READ>;

function useHealthWords(): (health: Health) => string {
	const { t } = useMessages(messages);
	return ({ status, version }) => {
		switch (status) {
			case "ok":
				return t("statusOk", version ?? "");
			case "error":
				return t("statusError");
			case "unknown":
				return t("statusUnknown");
		}
	};
}

/** The line under the endpoint's name on its Settings face. */
export function EndpointStatus({ held }: ThingSettingsProps<typeof EndpointKind, readonly ["hasKey", "health"]>) {
	const { t } = useMessages(messages);
	const words = useHealthWords();
	return <>{held.data.hasKey ? words(held.data.health) : t("noKeyTitle")}</>;
}

export function EndpointSettings({ held, readOnly }: SettingsProps) {
	const { t } = useMessages(messages);
	const words = useHealthWords();
	const { url, allowInsecureTls, hasKey, health } = held.data;
	const saving = useAction(held);
	const testing = useAction(held);
	// What was typed; `undefined` shows what is saved, as another editor changes it too.
	const [typedUrl, setTypedUrl] = useState<string | undefined>(undefined);
	const [typedTls, setTypedTls] = useState<boolean | undefined>(undefined);
	const [key, setKey] = useState("");
	const edit = readOnly ? undefined : held.can.edit;
	const read = held.can.read;
	const address = typedUrl ?? url;
	const insecure = typedTls ?? allowInsecureTls;
	const changed = address.trim() !== url || insecure !== allowInsecureTls || key !== "";
	const busy = saving.pending || testing.pending;
	// The server forgets the key on either change: said before Save, not after.
	const forgets = hasKey && key === "" && (address.trim() !== url || (insecure && !allowInsecureTls));

	const connection = (
		<ValueRow data={{ "data-portainer-health": health.status }} label={t("statusLabel")} value={words(health)} />
	);
	if (edit === undefined) {
		return (
			<RowList>
				<ValueRow label={t("addressLabel")} value={url} />
				{connection}
			</RowList>
		);
	}
	const save = () => {
		if (!changed || busy) return;
		void saving.run(async (ctx) => {
			await edit.configure({ url: address, allowInsecureTls: insecure, ...(key === "" ? {} : { key }) }, ctx);
			setTypedUrl(undefined);
			setTypedTls(undefined);
			setKey("");
		});
	};
	return (
		<div className={styles.settings} data-portainer-settings="">
			<RowList>
				<InputRow
					data={{ "data-portainer-url": "" }}
					description={t("urlNote")}
					label={t("urlLabel")}
					onChange={setTypedUrl}
					onSubmit={save}
					placeholder={t("urlPlaceholder")}
					value={address}
				/>
				<InputRow
					data={{ "data-portainer-key": "" }}
					description={t(hasKey ? "keySaved" : "keyNote")}
					label={t("keyLabel")}
					onChange={setKey}
					onSubmit={save}
					placeholder={t("keyPlaceholder")}
					secret
					value={key}
				/>
				<CheckRow
					checked={insecure}
					data={{ "data-portainer-tls": "" }}
					description={t("tlsNote")}
					disabled={busy}
					label={t("tlsLabel")}
					onChange={setTypedTls}
				/>
				{connection}
			</RowList>
			{forgets ? <RowNote data={{ "data-portainer-forgets": "" }}>{t("keyForgotten")}</RowNote> : null}
			{hasKey && health.status === "error" ? <ErrorLine text={health.message ?? undefined} /> : null}
			<ErrorLine text={saving.error ?? testing.error} />
			<div className={styles.buttons}>
				<Button
					data-portainer-save=""
					disabled={!changed || busy}
					hierarchy="primary"
					onClick={save}
					pending={saving.pending}
				>
					{t("save")}
				</Button>
				<Button
					data-portainer-test=""
					disabled={!hasKey || changed || busy}
					hierarchy="secondary"
					onClick={() => void testing.run(async (ctx) => void (await read?.check({}, ctx)))}
					pending={testing.pending}
				>
					{t("test")}
				</Button>
				{hasKey ? (
					<ConfirmPopover
						act={t("clearKey")}
						data={{ "data-portainer-confirm": "clear-key" }}
						onConfirm={async (ctx) => void (await edit.clearKey(ctx))}
						text={t("clearKeyText")}
						title={t("clearKeyTitle")}
						trigger={
							<Button data-portainer-clear-key="" disabled={busy} hierarchy="tertiary" semantic="negative">
								{t("clearKey")}
							</Button>
						}
					/>
				) : null}
			</div>
		</div>
	);
}

export function EndpointMake({ onState, blocked, prefill }: MakeProps<EndpointInput>) {
	const { t } = useMessages(messages);
	const [url, setUrl] = useState(prefill?.url ?? "");
	const [insecure, setInsecure] = useState(prefill?.allowInsecureTls ?? false);
	useMakeState(onState, (): MakeState<EndpointInput> => {
		const typed = url.trim();
		if (typed === "") return { kind: "missing", line: t("urlMissing") };
		const host = typed
			.replace(/^[a-z]+:\/\//i, "")
			.replace(/^[^/?#]*@/, "")
			.match(/^(\[[^\]]*\]|[^:/?#]*)(:\d+)?/)![0];
		return { kind: "ready", input: { url: typed, allowInsecureTls: insecure }, name: t("nameOn", host) };
	}, [url, insecure, t]);
	return (
		<div data-portainer-make="">
			<RowList>
				<InputRow
					autoFocus
					data={{ "data-portainer-url": "" }}
					description={t("urlNote")}
					label={t("urlLabel")}
					onChange={setUrl}
					placeholder={t("urlPlaceholder")}
					value={url}
				/>
				<CheckRow
					checked={insecure}
					data={{ "data-portainer-tls": "" }}
					description={t("tlsNote")}
					disabled={blocked}
					label={t("tlsLabel")}
					onChange={setInsecure}
				/>
			</RowList>
			<RowNote>{t("keyAfterMake")}</RowNote>
		</div>
	);
}
