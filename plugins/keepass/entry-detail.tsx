// One open entry: what identifies it, its live one-time code, its key's public facts, and its secrets, each revealed
// alone and hidden again after `REVEAL_MS`. Nothing secret outlives the component.

import { Button, CopyButton, Heading, Stack, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type Held,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { type EntryDetail, type KeyDetails, messages, type OneTimeCode, type VaultKind } from "./contract.ts";
import styles from "./keepass.module.css";
import type { VAULT_READ } from "./vault-view.tsx";

const REVEAL_MS = 30_000;

type HeldVault = Held<typeof VaultKind.contract, typeof VAULT_READ>;
type PartProps = { readonly held: HeldVault; readonly target: string };

export function EntryDetails({
	held,
	target,
	readOnly,
	onBack,
}: PartProps & { readonly readOnly: boolean; readonly onBack: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { overlap } = action;
	const read = held.can.read;
	const [detail, setDetail] = useState<EntryDetail>();
	useEffect(() => {
		if (read === undefined) return;
		let current = true;
		void overlap((ctx) => read.entry({ target }, ctx)).then((result) => {
			if (current && result.kind === "done") setDetail(result.value);
		});
		return () => {
			current = false;
		};
	}, [overlap, read, target]);
	return (
		<Stack align="stretch" gap="small">
			<div>
				<Button data-keepass-back density="compact" hierarchy="tertiary" onClick={onBack}>
					{t("backAction")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
			{detail === undefined ? (
				action.error === undefined ? (
					<RowNote>{t("searching")}</RowNote>
				) : null
			) : (
				<>
					<Facts detail={detail} />
					{detail.entry.hasCode && held.can.use !== undefined ? <LiveCode held={held} target={target} /> : null}
					{detail.attachments.length > 0 || detail.entry.kind === "ssh_key" || detail.entry.kind === "tls_cert" ? (
						<KeyFacts held={held} target={target} />
					) : null}
					<Secrets detail={detail} held={held} readOnly={readOnly} target={target} />
				</>
			)}
		</Stack>
	);
}

function Facts({ detail: { entry, attachments } }: { readonly detail: EntryDetail }) {
	const { t } = useMessages(messages);
	return (
		<section>
			<Heading className={styles.title} level={2} size={3}>
				{entry.title || entry.path}
			</Heading>
			<RowList data={{ "data-keepass-facts": "" }}>
				<Fact label={t("pathLabel")} value={entry.path} />
				<Fact copy label={t("usernameLabel")} value={entry.username} />
				<Fact copy label={t("addressLabel")} value={entry.url} />
				<Fact label={t("tagsLabel")} value={entry.tags.join(", ")} />
				<Fact
					label={t("expiresLabel")}
					value={
						entry.expiresAt === ""
							? ""
							: `${dayOf(entry.expiresAt)}${entry.expired ? ` (${t("badgeExpired").toLowerCase()})` : ""}`
					}
				/>
				<Fact label={t("attachmentsLabel")} value={attachments.join(", ")} />
			</RowList>
		</section>
	);
}

/** One fact's row, with a copy button when asked; nothing for an empty value. */
function Fact({
	label,
	value,
	copy = false,
}: {
	readonly label: string;
	readonly value: string;
	readonly copy?: boolean;
}) {
	if (value === "") return null;
	return (
		<ValueRow
			control={
				<span className={styles.value}>
					<span className={styles.text}>{value}</span>
					{copy ? <Copy label={label} value={value} /> : null}
				</span>
			}
			label={label}
		/>
	);
}

function Copy({ label, value }: { readonly label: string; readonly value: string }) {
	const { t } = useMessages(messages);
	return <CopyButton aria-label={t("copyLabel", label.toLowerCase())} copiedLabel={t("copied")} value={value} />;
}

/** The code with the moment it stops working, on this page's clock. */
type Live = { readonly code: OneTimeCode; readonly until: number };

/** The live code, asked for again when it changes while the page is on screen. */
function LiveCode({ held, target }: PartProps) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { overlap } = action;
	const codes = held.can.use;
	const [live, setLive] = useState<Live>();
	const [now, setNow] = useState(() => performance.now());
	const load = useCallback(async () => {
		if (codes === undefined) return;
		// The seconds left count from the ask: an answer that took long must not look valid for longer.
		const asked = performance.now();
		const result = await overlap((ctx) => codes.code({ target }, ctx));
		setNow(performance.now());
		setLive(
			result.kind === "done"
				? { code: result.value, until: asked + result.value.remainingSeconds * 1000 }
				: undefined,
		);
	}, [codes, overlap, target]);
	useEffect(() => void load(), [load]);
	useEffect(() => {
		if (live === undefined) return;
		let asked = false;
		const tick = setInterval(() => {
			const at = performance.now();
			setNow(at);
			if (asked || at < live.until || document.visibilityState !== "visible") return;
			asked = true;
			void load();
		}, 500);
		return () => clearInterval(tick);
	}, [live, load]);
	const left = live === undefined ? 0 : Math.max(0, Math.ceil((live.until - now) / 1000));
	return (
		<section data-keepass-code={live?.code.code ?? ""}>
			<RowHeading>{t("codeHeading")}</RowHeading>
			{live === undefined ? null : (
				<div className={styles.code}>
					<output className={styles.digits} data-expired={left === 0 ? "" : undefined}>
						{grouped(live.code.code)}
					</output>
					<Copy label={t("codeHeading")} value={live.code.code} />
					<span className={styles.muted}>{left === 0 ? t("codeExpired") : t("codeRemaining", left)}</span>
					<progress
						aria-hidden="true"
						className={styles.progress}
						max={live.code.period}
						value={Math.min(left, live.code.period)}
					/>
				</div>
			)}
			{live === undefined && action.error !== undefined ? (
				<Button hierarchy="secondary" onClick={() => void load()} pending={action.pending}>
					{t("showCodeAction")}
				</Button>
			) : null}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** A code in two halves, as authenticators show it. */
function grouped(code: string): string {
	const half = Math.ceil(code.length / 2);
	return `${code.slice(0, half)} ${code.slice(half)}`;
}

/** The entry's SSH or TLS key, inspected on demand. */
function KeyFacts({ held, target }: PartProps) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [key, setKey] = useState<KeyDetails>();
	const read = held.can.read;
	const inspect = async () => {
		if (read === undefined) return;
		const result = await action.run((ctx) => read.inspectKey({ target }, ctx));
		if (result.kind === "done") setKey(result.value);
	};
	return (
		<section data-keepass-key={key?.fingerprint}>
			<RowHeading>{t("keyHeading")}</RowHeading>
			{key === undefined ? (
				<Button data-keepass-inspect hierarchy="secondary" onClick={() => void inspect()} pending={action.pending}>
					{t("inspectAction")}
				</Button>
			) : (
				<RowList>
					<Fact label={t("algorithmLabel")} value={key.algorithm} />
					<Fact copy label={t("fingerprintLabel")} value={key.fingerprint} />
					<Fact copy label={t("publicKeyLabel")} value={key.publicKey} />
					<Fact label={t("commentLabel")} value={key.comment} />
					<Fact
						label={t("privateKeyLabel")}
						value={
							key.encrypted
								? t("privateKeyEncrypted")
								: key.hasPrivateKey
									? t("privateKeyStored")
									: t("privateKeyNone")
						}
					/>
					{key.certificate === null ? null : (
						<>
							<Fact label={t("subjectLabel")} value={key.certificate.subject} />
							<Fact label={t("issuerLabel")} value={key.certificate.issuer} />
							<Fact label={t("dnsLabel")} value={key.certificate.dnsNames.join(", ")} />
							<Fact
								label={t("validLabel")}
								value={`${t("validRange", dayOf(key.certificate.notBefore), dayOf(key.certificate.notAfter))}${
									key.certificate.expired ? ` (${t("badgeExpired").toLowerCase()})` : ""
								}`}
							/>
						</>
					)}
				</RowList>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

function Secrets({
	held,
	target,
	detail,
	readOnly,
}: PartProps & { readonly detail: EntryDetail; readonly readOnly: boolean }) {
	const { t } = useMessages(messages);
	const rows: ReactNode[] = [];
	const may = held.can.use !== undefined;
	const isKey = detail.entry.kind === "ssh_key" || detail.entry.kind === "tls_cert";
	const add = (field: string, label: string) =>
		rows.push(
			<Secret
				field={field}
				held={held}
				key={field}
				label={label}
				// A key's password opens its private key.
				rotatable={!readOnly && !isKey && detail.rotatable.includes(field)}
				target={target}
			/>,
		);
	if (detail.entry.hasPassword) add("Password", t("passwordField"));
	if (detail.entry.hasNotes) add("Notes", t("notesField"));
	for (const field of detail.fields) add(field, field);
	return (
		<section>
			<RowHeading>{t("secretsHeading")}</RowHeading>
			<RowNote>{rows.length === 0 ? t("noSecrets") : may ? t("secretsNote") : t("secretsReader")}</RowNote>
			{rows.length === 0 ? null : <RowList data={{ "data-keepass-secrets": "" }}>{rows}</RowList>}
		</section>
	);
}

function Secret({
	held,
	target,
	field,
	label,
	rotatable,
}: PartProps & { readonly field: string; readonly label: string; readonly rotatable: boolean }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const secrets = held.can.use;
	const write = rotatable ? held.can.write : undefined;
	const [value, setValue] = useState<string>();
	const [step, setStep] = useState<"idle" | "asking" | "rotated">("idle");
	useEffect(() => {
		if (value === undefined) return;
		const hiding = setTimeout(() => setValue(undefined), REVEAL_MS);
		return () => clearTimeout(hiding);
	}, [value]);
	const reveal = async () => {
		if (secrets === undefined) return;
		const result = await action.run((ctx) => secrets.secret({ target, field }, ctx));
		if (result.kind === "done") setValue(result.value.value);
	};
	const rotate = async () => {
		if (write === undefined) return;
		const generator = { kind: "password", length: 24 } as const;
		const result = await action.run((ctx) => write.rotate({ target, field, generator }, ctx));
		if (result.kind !== "done") return;
		setValue(undefined);
		setStep("rotated");
	};
	return (
		<>
			<ValueRow
				control={
					secrets === undefined ? (
						<span className={styles.muted}>••••••••</span>
					) : (
						<span className={styles.value}>
							{value === undefined ? null : <Copy label={label} value={value} />}
							<Button
								aria-label={`${value === undefined ? t("revealAction") : t("hideAction")}: ${label}`}
								density="compact"
								hierarchy="tertiary"
								onClick={() => (value === undefined ? void reveal() : setValue(undefined))}
								pending={action.pending}
							>
								{value === undefined ? t("revealAction") : t("hideAction")}
							</Button>
							{write === undefined ? null : (
								<Button
									aria-label={`${t("rotateAction")}: ${label}`}
									density="compact"
									disabled={action.pending || step === "asking"}
									hierarchy="tertiary"
									onClick={() => setStep("asking")}
								>
									{t("rotateAction")}
								</Button>
							)}
						</span>
					)
				}
				data={{ "data-keepass-secret": field }}
				label={label}
			/>
			{step === "asking" ? (
				<li className={styles.revealed} data-keepass-rotate={field}>
					<Stack align="stretch" gap="small">
						<Text className={styles.muted}>{t("rotateAsk", label)}</Text>
						<Stack direction="row" gap="small" wrap="wrap">
							<Button
								density="compact"
								onClick={() => void rotate()}
								pending={action.pending}
								semantic="negative"
							>
								{t("rotateAction")}
							</Button>
							<Button
								density="compact"
								disabled={action.pending}
								hierarchy="tertiary"
								onClick={() => setStep("idle")}
							>
								{t("cancelAction")}
							</Button>
						</Stack>
					</Stack>
				</li>
			) : step === "rotated" ? (
				<li className={styles.revealed} data-keepass-rotated={field}>
					<Text className={styles.muted}>{t("rotated")}</Text>
				</li>
			) : null}
			{value === undefined && action.error === undefined ? null : (
				<li className={styles.revealed}>
					{value === undefined ? null : <Text render={<pre className={styles.secret} />}>{value}</Text>}
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

/** An RFC 3339 time as its day in the reader's locale; the text itself when it isn't one. */
function dayOf(time: string): string {
	const date = new Date(time);
	return Number.isNaN(date.getTime()) ? time : date.toLocaleDateString(undefined, { dateStyle: "medium" });
}
