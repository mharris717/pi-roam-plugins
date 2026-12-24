// A cluster's connection: the form that makes one (an address, a token and its secret, and the server's certificate to
// check when no public authority vouches for it), and the Settings part with what agents may do and Disconnect. The
// secret is only ever typed: nothing stored comes back to the page.
import { Button, Notice, Stack } from "@earendil-works/elanor-react";
import {
	ActionRow,
	ConfirmSheet,
	ErrorLine,
	type Held,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useThing,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type AgentAccess, type Certificate, ClusterKind, type Connection } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./proxmox.module.css";

/**
 * What the Settings part reads: its registration's `read` (`web.tsx`). Only what every reader is given: the part isn't
 * shown to those who lack any of it, and the connection is for those who manage the cluster (`ConnectionPart`).
 */
export const SETTINGS_READ = ["agentAccess"] as const;

type Manage = NonNullable<Held<typeof ClusterKind.contract, readonly never[]>["can"]["manage"]>;

/** The connection's form; `now` is the one in use, its address and token filled in. */
export function ConnectionForm({
	manage,
	owner,
	now,
}: {
	readonly manage: Manage;
	readonly owner: Parameters<typeof useAction>[0];
	readonly now: Connection | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(owner);
	const connected = now !== undefined && now.url !== "";
	const [url, setUrl] = useState<string>();
	const [tokenId, setTokenId] = useState<string>();
	const [secret, setSecret] = useState("");
	const [certificate, setCertificate] = useState<Certificate>();
	const typed = { url: url ?? now?.url ?? "", tokenId: tokenId ?? now?.tokenId ?? "", secret };
	const ready = typed.url.trim() !== "" && typed.tokenId.trim() !== "" && secret.trim() !== "";
	// A certificate shown is the typed address's: another address asks again.
	const editing =
		<T,>(set: (value: T) => void) =>
		(value: T) => {
			setCertificate(undefined);
			set(value);
		};
	const connect = async (fingerprint: string) => {
		if (!ready) return;
		const result = await action.run((ctx) => manage.connect({ ...typed, fingerprint }, ctx));
		if (result.kind !== "done") return;
		if (result.value.kind === "untrusted") return setCertificate(result.value.certificate);
		setCertificate(undefined);
		setUrl(undefined);
		setTokenId(undefined);
		setSecret("");
	};
	return (
		<form
			className={styles.section}
			data-proxmox-connection={certificate === undefined ? "form" : "certificate"}
			onSubmit={(event) => {
				event.preventDefault();
				void connect(certificate?.fingerprint ?? "");
			}}
		>
			<RowNote>{t("connectHint")}</RowNote>
			<RowList>
				<InputRow
					label={t("address")}
					value={typed.url}
					onChange={editing(setUrl)}
					placeholder="pve.example.com:8006"
					data={{ "data-proxmox-url": "" }}
				/>
				<InputRow
					label={t("tokenId")}
					value={typed.tokenId}
					onChange={editing(setTokenId)}
					placeholder="pi@pve!roam"
					data={{ "data-proxmox-token": "" }}
				/>
				<InputRow
					label={t("tokenSecret")}
					value={secret}
					onChange={editing(setSecret)}
					secret
					data={{ "data-proxmox-secret": "" }}
				/>
			</RowList>
			{connected ? <RowNote>{t("secretKept")}</RowNote> : null}
			{certificate === undefined ? null : <CertificateCheck certificate={certificate} />}
			<ErrorLine text={action.error} />
			<Stack direction="row" gap="small">
				<Button type="submit" disabled={!ready} pending={action.pending} data-proxmox-connect="">
					{certificate !== undefined ? t("trust") : connected ? t("reconnect") : t("connect")}
				</Button>
				{certificate === undefined ? null : (
					<Button hierarchy="tertiary" onClick={() => setCertificate(undefined)}>
						{t("cancel")}
					</Button>
				)}
			</Stack>
		</form>
	);
}

/** The certificate the server shows, for a person to compare before the token goes there. */
function CertificateCheck({ certificate }: { readonly certificate: Certificate }) {
	const { t } = useMessages(messages);
	return (
		<Stack gap="small" data-proxmox-certificate="">
			<Notice.Root semantic="warning">
				<Notice.Icon />
				<Notice.Title>{t("certificateTitle")}</Notice.Title>
			</Notice.Root>
			<RowNote>{t("certificateText")}</RowNote>
			<div className={styles.card}>
				<div>
					<p className={styles.muted}>{t("certificateFingerprint")}</p>
					<span className={styles.fingerprint} data-proxmox-fingerprint="">
						{certificate.fingerprint}
					</span>
				</div>
				<p className={styles.muted}>{`${t("certificateSubject")}: ${certificate.subject}`}</p>
				<p className={styles.muted}>{`${t("certificateIssuer")}: ${certificate.issuer}`}</p>
				<p className={styles.muted}>{`${t("certificateValidTo")}: ${certificate.validTo}`}</p>
			</div>
		</Stack>
	);
}

/** What a token may do, in the order it is told. */
const MAY = ["read", "power", "snapshot", "backup", "commands"] as const;

/** The Settings part: agents' access for every reader, the connection for those who manage it. */
export function ClusterSettingsPart({
	workspace,
	thing,
	held,
	readOnly,
}: Pick<ThingSettingsProps<typeof ClusterKind, typeof SETTINGS_READ>, "workspace" | "thing" | "held" | "readOnly">) {
	const { t } = useMessages(messages);
	const { agentAccess } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const action = useAction(held);
	return (
		<Stack gap="medium" data-proxmox-settings="">
			<RowList>
				<PickRow<AgentAccess>
					label={t("agentAccess")}
					description={t("agentAccessHint")}
					options={[
						{ value: "ask", label: t("agentsAsk") },
						{ value: "readonly", label: t("agentsRead") },
					]}
					value={agentAccess}
					{...(manage === undefined
						? {}
						: {
								onPick: (access: AgentAccess) =>
									void action.run((ctx) => manage.setAgentAccess({ access }, ctx)),
							})}
					data={{ "data-proxmox-agents": agentAccess }}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			{manage === undefined ? null : <ManagedConnection workspace={workspace} thing={thing} />}
		</Stack>
	);
}

/** The connection, read here by itself: only those who manage the cluster are given it. */
function ManagedConnection({
	workspace,
	thing,
}: Pick<ThingSettingsProps<typeof ClusterKind, typeof SETTINGS_READ>, "workspace" | "thing">) {
	const hold = useThing(ClusterKind, workspace, thing, ["connection"]);
	return hold.kind === "ready" ? <ConnectionPart held={hold.held} /> : null;
}

/** The connection's certificate, form, test and end. */
function ConnectionPart({ held }: { readonly held: Held<typeof ClusterKind.contract, readonly ["connection"]> }) {
	const { t } = useMessages(messages);
	const { connection } = held.data;
	const manage = held.can.manage;
	const action = useAction(held);
	const [leaving, setLeaving] = useState(false);
	const [tested, setTested] = useState<string>();
	if (manage === undefined) return null;
	const connected = connection.url !== "";
	const test = async () => {
		setTested(undefined);
		const settled = await action.run((ctx) => manage.test({}, ctx));
		if (settled.kind !== "done") return;
		const { version, milliseconds, may } = settled.value;
		const list = MAY.filter((each) => may[each]).map((each) => t(`may_${each}`));
		const says = list.length === 0 ? t("tokenMayNothing") : t("tokenMay", new Intl.ListFormat("en").format(list));
		setTested(`${t("tested", version, milliseconds)} ${says}`);
	};
	return (
		<>
			<RowHeading>{t("connection")}</RowHeading>
			{connected ? (
				<RowList>
					<ValueRow
						label={t("certificateFingerprint")}
						description={
							connection.fingerprint === "" ? (
								t("trustedPublicly")
							) : (
								<span className={styles.fingerprint}>{connection.fingerprint}</span>
							)
						}
					/>
				</RowList>
			) : null}
			<ConnectionForm manage={manage} owner={held} now={connection} />
			{connected ? (
				<RowList>
					<ActionRow label={t("test")} onChoose={() => void test()} data={{ "data-proxmox-test": "" }} />
				</RowList>
			) : null}
			<ErrorLine text={action.error} />
			{!connected || tested === undefined ? null : <RowNote>{tested}</RowNote>}
			{connected ? (
				<RowList>
					<ActionRow
						danger
						label={t("disconnect")}
						onChoose={() => setLeaving(true)}
						data={{ "data-proxmox-disconnect": "" }}
					/>
				</RowList>
			) : null}
			{leaving ? (
				<ConfirmSheet
					title={t("disconnectTitle")}
					text={t("disconnectText")}
					act={t("disconnect")}
					onConfirm={(ctx) => manage.disconnect(ctx)}
					onClose={() => setLeaving(false)}
				/>
			) : null}
		</>
	);
}
