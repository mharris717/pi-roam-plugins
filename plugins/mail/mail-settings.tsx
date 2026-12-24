// The mailbox's Settings part: where mail comes from, how approved mail leaves, and whether it may. A saved password or key is never
// shown again, only that there is one.

import { Button, Input } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { type FormEvent, useMemo, useState } from "react";
import type { Mailbox } from "./bytes.ts";
import {
	M365_FLOW,
	type MailboxId,
	type MailboxKind,
	type MailSettings,
	type Security,
	type SettingsView,
} from "./contract.ts";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";
import { Choice, Labelled } from "./parts.tsx";

/** What the part reads: its registration's `read` (`web.tsx`). */
export const SETTINGS_READ = ["overview"] as const;

/** The usual port of each protection. */
const PORTS = {
	imap: { tls: 993, starttls: 143, none: 143 },
	smtp: { tls: 465, starttls: 587, none: 25 },
} as const;

export function MailboxSettings({
	held,
	readOnly,
	thing,
}: ThingSettingsProps<typeof MailboxKind, typeof SETTINGS_READ>) {
	const edit = readOnly ? undefined : held.can.edit;
	return edit === undefined ? null : <Accounts edit={edit} mailbox={thing} />;
}

function Accounts({ edit, mailbox }: { readonly edit: Mailbox<"edit">; readonly mailbox: MailboxId }) {
	const view = useWatch(edit.accounts);
	return view === undefined ? null : (
		<div className={styles.settings}>
			<AccountsForm edit={edit} mailbox={mailbox} view={view} />
		</div>
	);
}

/** The form's fields: every kind's at once, so switching one off and on again loses nothing typed. */
type Fields = {
	readonly fromName: string;
	readonly fromAddress: string;
	readonly inbound: "none" | "imap" | "m365";
	readonly imapHost: string;
	readonly imapPort: string;
	readonly imapSecurity: Security;
	readonly imapUser: string;
	readonly tenant: string;
	readonly client: string;
	readonly folder: string;
	readonly minutes: string;
	readonly sending: boolean;
	readonly outbound: "none" | "smtp" | "api" | "m365";
	readonly smtpHost: string;
	readonly smtpPort: string;
	readonly smtpSecurity: Security;
	readonly smtpUser: string;
	readonly url: string;
};

/** Mail services people have accounts with, reached with an app password. */
const PROVIDERS = {
	gmail: { name: "Gmail", imap: "imap.gmail.com", smtp: "smtp.gmail.com", smtpSecurity: "tls" },
	icloud: { name: "iCloud", imap: "imap.mail.me.com", smtp: "smtp.mail.me.com", smtpSecurity: "starttls" },
	fastmail: { name: "Fastmail", imap: "imap.fastmail.com", smtp: "smtp.fastmail.com", smtpSecurity: "tls" },
	yahoo: { name: "Yahoo", imap: "imap.mail.yahoo.com", smtp: "smtp.mail.yahoo.com", smtpSecurity: "tls" },
} as const;
type Provider = keyof typeof PROVIDERS;
const PROVIDER_IDS = Object.keys(PROVIDERS) as Provider[];

function fieldsOf({ from, inbound, outbound, sending }: MailSettings): Fields {
	const imap = inbound?.kind === "imap" ? inbound : undefined;
	const m365 = inbound?.kind === "m365" ? inbound : undefined;
	const smtp = outbound?.kind === "smtp" ? outbound : undefined;
	return {
		fromName: from.name,
		fromAddress: from.address,
		inbound: inbound?.kind ?? "none",
		imapHost: imap?.host ?? "",
		imapPort: String(imap?.port ?? PORTS.imap.tls),
		imapSecurity: imap?.security ?? "tls",
		imapUser: imap?.user ?? "",
		tenant: m365?.tenant ?? "",
		client: m365?.client ?? "",
		folder: inbound?.folder ?? "INBOX",
		minutes: String(inbound?.minutes ?? 15),
		sending,
		outbound: outbound?.kind ?? "none",
		smtpHost: smtp?.host ?? "",
		smtpPort: String(smtp?.port ?? PORTS.smtp.tls),
		smtpSecurity: smtp?.security ?? "tls",
		smtpUser: smtp?.user ?? "",
		url: outbound?.kind === "api" ? outbound.url : "https://api.resend.com/emails",
	};
}

function settingsOf(fields: Fields): MailSettings {
	const reads = { folder: fields.folder.trim(), minutes: Number(fields.minutes) };
	return {
		from: { name: fields.fromName.trim(), address: fields.fromAddress.trim() },
		inbound:
			fields.inbound === "none"
				? null
				: fields.inbound === "m365"
					? { kind: "m365", tenant: fields.tenant.trim(), client: fields.client.trim(), ...reads }
					: {
							kind: "imap",
							host: fields.imapHost.trim(),
							port: Number(fields.imapPort),
							security: fields.imapSecurity,
							user: fields.imapUser.trim(),
							...reads,
						},
		sending: fields.sending && fields.outbound !== "none",
		outbound:
			fields.outbound === "smtp"
				? {
						kind: "smtp",
						host: fields.smtpHost.trim(),
						port: Number(fields.smtpPort),
						security: fields.smtpSecurity,
						user: fields.smtpUser.trim(),
					}
				: fields.outbound === "api"
					? { kind: "api", url: fields.url.trim() }
					: fields.outbound === "m365"
						? { kind: "m365" }
						: null,
	};
}

function AccountsForm({
	edit,
	mailbox,
	view,
}: {
	readonly edit: Mailbox<"edit">;
	readonly mailbox: MailboxId;
	readonly view: SettingsView;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	// What was typed and is not saved; none: the form follows the settings as they are.
	const [typed, setTyped] = useState<Fields>();
	const [inboundSecret, setInboundSecret] = useState("");
	const [outboundSecret, setOutboundSecret] = useState("");
	const [notice, setNotice] = useState<string>();
	const fields = typed ?? fieldsOf(view.settings);
	const set = (change: Partial<Fields>) => {
		setTyped({ ...fields, ...change });
		setNotice(undefined);
	};
	const text = (name: { [K in keyof Fields]: Fields[K] extends string ? K : never }[keyof Fields]) => ({
		name,
		value: fields[name],
		autoComplete: "off",
		disabled: action.pending,
		onChange: (event: { readonly currentTarget: { readonly value: string } }) =>
			set({ [name]: event.currentTarget.value }),
	});
	/** The protection chosen, and its usual port when the port was the last one's usual. */
	const secured = (of: "imap" | "smtp", security: Security) => {
		const usual = PORTS[of];
		const [port, last] =
			of === "imap" ? [fields.imapPort, fields.imapSecurity] : [fields.smtpPort, fields.smtpSecurity];
		const next = port === String(usual[last]) ? String(usual[security]) : port;
		set(of === "imap" ? { imapSecurity: security, imapPort: next } : { smtpSecurity: security, smtpPort: next });
	};
	const provider = PROVIDER_IDS.find((id) => PROVIDERS[id].imap === fields.imapHost.trim()) ?? "other";
	/** Fills in a service's servers, for both ways; the user name is the address there. */
	const provide = (id: Provider) => {
		const { imap, smtp, smtpSecurity } = PROVIDERS[id];
		set({
			imapHost: imap,
			imapSecurity: "tls",
			imapPort: String(PORTS.imap.tls),
			outbound: "smtp",
			smtpHost: smtp,
			smtpSecurity,
			smtpPort: String(PORTS.smtp[smtpSecurity]),
		});
	};
	const securities = [
		{ value: "tls", label: t("securityTls") },
		{ value: "starttls", label: t("securityStarttls") },
		{ value: "none", label: t("securityNone") },
	] as const;
	const dirty = typed !== undefined || inboundSecret !== "" || outboundSecret !== "";

	const save = async (event: FormEvent) => {
		event.preventDefault();
		const result = await action.run(async (context) => {
			await edit.setSettings(settingsOf(fields), context);
			if (fields.inbound === "imap" && inboundSecret !== "") {
				await edit.setSecret({ account: "inbound", secret: inboundSecret }, context);
			}
			if ((fields.outbound === "smtp" || fields.outbound === "api") && outboundSecret !== "") {
				await edit.setSecret({ account: "outbound", secret: outboundSecret }, context);
			}
		});
		if (result.kind !== "done") return;
		setTyped(undefined);
		setInboundSecret("");
		setOutboundSecret("");
		setNotice(t("saved"));
	};
	const test = async (account: "inbound" | "outbound") => {
		setNotice(undefined);
		const result = await action.run((context) => edit.testAccount({ account }, context));
		if (result.kind === "done") setNotice(t("tested"));
	};
	const secret = (label: string, name: string, kept: boolean, value: string, onValue: (value: string) => void) => (
		<Labelled label={label}>
			<Input
				autoComplete="new-password"
				disabled={action.pending}
				name={name}
				placeholder={t(kept ? "passwordStored" : "passwordMissing")}
				type="password"
				value={value}
				onChange={(event) => {
					onValue(event.currentTarget.value);
					setNotice(undefined);
				}}
			/>
		</Labelled>
	);

	const reads = (
		<>
			<Labelled label={t("folder")}>
				<Input required {...text("folder")} />
			</Labelled>
			<Labelled label={t("minutes")}>
				<Input required inputMode="numeric" pattern="[0-9]{1,4}" {...text("minutes")} />
			</Labelled>
		</>
	);

	return (
		<>
			<form className={styles.settings} data-mail-settings="" onSubmit={(event) => void save(event)}>
				<RowHeading>{t("inboundHeading")}</RowHeading>
				<RowNote>{t("inboundNote")}</RowNote>
				<div className={styles.formGrid}>
					<Labelled wide label={t("inboundKind")}>
						<Choice
							disabled={action.pending}
							name="inbound"
							options={
								[
									{ value: "none", label: t("inboundNone") },
									{ value: "imap", label: t("inboundImap") },
									{ value: "m365", label: t("microsoft") },
								] as const
							}
							value={fields.inbound}
							// Mail leaves through Microsoft 365 only where it comes from there too.
							onChange={(inbound) =>
								set({
									inbound,
									...(inbound !== "m365" && fields.outbound === "m365" ? { outbound: "none" } : {}),
									...(inbound === "m365" && fields.outbound === "none" ? { outbound: "m365" } : {}),
								})
							}
						/>
					</Labelled>
				</div>
				{fields.inbound === "m365" && (
					<>
						<RowNote>{t("m365Note")}</RowNote>
						<div className={styles.formGrid}>
							<Labelled label={t("tenant")}>
								<Input required placeholder="example.com" {...text("tenant")} />
							</Labelled>
							<Labelled label={t("client")}>
								<Input required placeholder="00000000-0000-0000-0000-000000000000" {...text("client")} />
							</Labelled>
							{reads}
						</div>
					</>
				)}
				{fields.inbound === "imap" && (
					<div className={styles.formGrid}>
						<Labelled wide label={t("provider")}>
							<Choice
								disabled={action.pending}
								name="provider"
								options={[
									{ value: "other", label: t("providerOther") },
									...PROVIDER_IDS.map((id) => ({ value: id, label: PROVIDERS[id].name })),
								]}
								value={provider}
								onChange={(id) => {
									if (id !== "other") provide(id);
								}}
							/>
						</Labelled>
						{provider !== "other" && <p className={`${styles.quiet} ${styles.wide}`}>{t("providerNote")}</p>}
						<Labelled wide label={t("host")}>
							<Input required placeholder="imap.example.com" {...text("imapHost")} />
						</Labelled>
						<Labelled label={t("security")}>
							<Choice
								disabled={action.pending}
								name="imapSecurity"
								options={securities}
								value={fields.imapSecurity}
								onChange={(security) => secured("imap", security)}
							/>
						</Labelled>
						<Labelled label={t("port")}>
							<Input required inputMode="numeric" pattern="[0-9]{1,5}" {...text("imapPort")} />
						</Labelled>
						<Labelled label={t("user")}>
							<Input required {...text("imapUser")} />
						</Labelled>
						{secret(t("password"), "inboundSecret", view.inboundSecret, inboundSecret, setInboundSecret)}
						{reads}
					</div>
				)}

				<RowHeading>{t("outboundHeading")}</RowHeading>
				<RowNote>{t("outboundNote")}</RowNote>
				<div className={styles.formGrid}>
					<Labelled wide label={t("outboundKind")}>
						<Choice
							disabled={action.pending}
							name="outbound"
							options={
								[
									{ value: "none", label: t("outboundNone") },
									{ value: "smtp", label: t("outboundSmtp") },
									{ value: "api", label: t("outboundApi") },
									...(fields.inbound === "m365" ? [{ value: "m365", label: t("microsoft") } as const] : []),
								] as const
							}
							value={fields.outbound}
							onChange={(outbound) => set({ outbound })}
						/>
					</Labelled>
					{fields.outbound !== "none" && (
						<>
							<Labelled label={t("fromName")}>
								<Input maxLength={200} {...text("fromName")} />
							</Labelled>
							<Labelled label={t("fromAddress")}>
								<Input
									placeholder="me@example.com"
									// A sign-in to Microsoft 365 fills it in.
									required={fields.outbound !== "m365"}
									{...text("fromAddress")}
								/>
							</Labelled>
						</>
					)}
					{fields.outbound === "smtp" && (
						<>
							<Labelled wide label={t("host")}>
								<Input required placeholder="smtp.example.com" {...text("smtpHost")} />
							</Labelled>
							<Labelled label={t("security")}>
								<Choice
									disabled={action.pending}
									name="smtpSecurity"
									options={securities}
									value={fields.smtpSecurity}
									onChange={(security) => secured("smtp", security)}
								/>
							</Labelled>
							<Labelled label={t("port")}>
								<Input required inputMode="numeric" pattern="[0-9]{1,5}" {...text("smtpPort")} />
							</Labelled>
							<Labelled label={t("user")}>
								<Input {...text("smtpUser")} />
							</Labelled>
							{secret(t("password"), "outboundSecret", view.outboundSecret, outboundSecret, setOutboundSecret)}
						</>
					)}
					{fields.outbound === "api" && (
						<>
							<Labelled wide label={t("apiUrl")}>
								<Input required {...text("url")} />
							</Labelled>
							{secret(t("apiKey"), "outboundSecret", view.outboundSecret, outboundSecret, setOutboundSecret)}
						</>
					)}
				</div>
				{fields.outbound !== "none" && (
					<RowList>
						<CheckRow
							checked={fields.sending}
							disabled={action.pending}
							label={t("allowSending")}
							onChange={(sending) => set({ sending })}
						/>
					</RowList>
				)}
				{(fields.inbound === "imap" || fields.outbound === "smtp" || fields.outbound === "api") && (
					<RowNote>{t("secretsCleared")}</RowNote>
				)}
				<ErrorLine text={action.error} />
				{notice !== undefined && <output className={styles.quiet}>{notice}</output>}
				<div className={styles.actions}>
					<Button disabled={!dirty} pending={action.pending} type="submit">
						{t("save")}
					</Button>
					{view.settings.inbound !== null && view.inboundSecret && (
						<Button disabled={dirty || action.pending} hierarchy="secondary" onClick={() => void test("inbound")}>
							{t("testInbound")}
						</Button>
					)}
					{view.settings.outbound?.kind === "smtp" && (
						<Button
							disabled={dirty || action.pending}
							hierarchy="secondary"
							onClick={() => void test("outbound")}
						>
							{t("testOutbound")}
						</Button>
					)}
				</div>
			</form>
			{view.settings.inbound?.kind === "m365" && fields.inbound === "m365" && (
				<MicrosoftSignIn dirty={dirty} edit={edit} mailbox={mailbox} view={view} />
			)}
		</>
	);
}

/** Who is signed in to the Microsoft 365 account, and signing in: Auth's form, its steps under the button. */
function MicrosoftSignIn({
	dirty,
	edit,
	mailbox,
	view: { account, maySend, settings },
}: {
	readonly dirty: boolean;
	readonly edit: Mailbox<"edit">;
	readonly mailbox: MailboxId;
	readonly view: SettingsView;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const forThing = useMemo(
		() => ({
			thing: mailbox,
			start: (method: string, context: Context) => edit.startSignIn({ method }, context),
		}),
		[edit, mailbox],
	);
	const wantsMore = account !== "" && settings.sending && settings.outbound?.kind === "m365" && !maySend;
	return (
		<section className={styles.settings} data-mail-microsoft="">
			<RowHeading>{t("microsoft")}</RowHeading>
			{account !== "" && <p className={styles.accountName}>{t("m365Account", account)}</p>}
			{wantsMore && <p className={styles.warning}>{t("m365MissingSend")}</p>}
			{dirty ? (
				<RowNote>{t("m365SaveFirst")}</RowNote>
			) : (
				<SignInForm
					flow={M365_FLOW}
					forThing={forThing}
					label={t(account === "" ? "m365SignIn" : "m365SignInAgain")}
					name={t("microsoft")}
					onDone={(attempt) => void action.run((context) => edit.signIn({ attempt }, context))}
				/>
			)}
			{account !== "" && (
				<div className={styles.actions}>
					<Button
						hierarchy="secondary"
						pending={action.pending}
						onClick={() => void action.run((context) => edit.signOut({}, context))}
					>
						{t("m365SignOut")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}
