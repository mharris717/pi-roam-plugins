// The vault's make form: a keepass-mcp server's address, or a .kdbx file that a program on This device opens. The master
// password is asked for in the vault itself, not here.

import { isFullPath, lastName } from "@earendil-works/pi-roam/v1";
import {
	InputRow,
	type MakeProps,
	PickRow,
	RowList,
	RowNote,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { messages, type VaultSource } from "./contract.ts";

type Draft = {
	readonly kind: VaultSource["kind"];
	readonly url: string;
	readonly webUrl: string;
	readonly command: string;
	readonly vault: string;
	readonly keyFile: string;
};

const EMPTY: Draft = { kind: "http", url: "", webUrl: "", command: "keepass-mcp", vault: "", keyFile: "" };

type Checked =
	| { readonly kind: "ready"; readonly source: VaultSource; readonly host: string }
	| { readonly kind: "ready"; readonly source: VaultSource; readonly host?: undefined; readonly name: string }
	| { readonly kind: "missing"; readonly key: "missingUrl" | "missingVault" | "missingCommand" | "badKeyFile" };

function checked(draft: Draft): Checked {
	if (draft.kind === "http") {
		const url = URL.parse(draft.url.trim());
		const webUrl = draft.webUrl.trim();
		if (url === null || !/^https?:$/.test(url.protocol)) return { kind: "missing", key: "missingUrl" };
		if (webUrl !== "" && !URL.canParse(webUrl)) return { kind: "missing", key: "missingUrl" };
		const source: VaultSource = { kind: "http", url: url.href, ...(webUrl === "" ? {} : { webUrl }) };
		return { kind: "ready", source, host: url.hostname };
	}
	const command = draft.command.trim();
	const vault = draft.vault.trim();
	const keyFile = draft.keyFile.trim();
	if (command === "") return { kind: "missing", key: "missingCommand" };
	if (!isFullPath(vault)) return { kind: "missing", key: "missingVault" };
	if (keyFile !== "" && !isFullPath(keyFile)) return { kind: "missing", key: "badKeyFile" };
	const source: VaultSource = { kind: "process", command, vault, ...(keyFile === "" ? {} : { keyFile }) };
	return { kind: "ready", source, name: lastName(vault).replace(/\.kdbx$/i, "") };
}

export function VaultMake({ onState }: MakeProps<{ source: VaultSource }>) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(EMPTY);
	// One object per draft: the frame is told again only when it changes.
	const result = useMemo(() => checked(draft), [draft]);
	useMakeState(
		onState,
		() =>
			result.kind === "ready"
				? {
						kind: "ready",
						input: { source: result.source },
						name: result.host === undefined ? result.name : t("nameOn", result.host),
					}
				: { kind: "missing", line: t(result.key) },
		[result, t],
	);
	const options = useMemo(
		() => [
			{ value: "http" as const, label: t("sourceHttp") },
			{ value: "process" as const, label: t("sourceProcess") },
		],
		[t],
	);
	const field = (name: Exclude<keyof Draft, "kind">, label: string, placeholder: string) => (
		<InputRow
			data={{ "data-keepass-field": name }}
			label={label}
			onChange={(value) => setDraft((before) => ({ ...before, [name]: value }))}
			placeholder={placeholder}
			value={draft[name]}
		/>
	);
	return (
		<div data-keepass-make={draft.kind}>
			<RowList>
				<PickRow
					data={{ "data-keepass-source-kind": "" }}
					label={t("sourceLabel")}
					onPick={(kind) => setDraft((before) => ({ ...before, kind }))}
					options={options}
					presentation="dropdown"
					value={draft.kind}
				/>
				{draft.kind === "http" ? (
					<>
						{field("url", t("urlLabel"), "http://127.0.0.1:8080/mcp")}
						{field("webUrl", t("webUrlLabel"), "http://127.0.0.1:8080/")}
					</>
				) : (
					<>
						{field("vault", t("vaultLabel"), "/home/me/vault.kdbx")}
						{field("keyFile", t("keyFileLabel"), "/home/me/vault.keyx")}
						{field("command", t("commandLabel"), "keepass-mcp")}
					</>
				)}
			</RowList>
			<RowNote>{draft.kind === "http" ? t("httpNote") : t("processNote")}</RowNote>
		</div>
	);
}
