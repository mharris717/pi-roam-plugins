// The small parts the mailbox's views share: a labelled field, dates, a loader for what a method answers.

import { Button, Chip, Text } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { DraftRow, MailAddress } from "./contract.ts";
import styles from "./mail.module.css";
import { messages } from "./messages.ts";

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const year = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A moment as a list shows it: the time today, else the day. */
export function shortDate(at: number): string {
	const date = new Date(at);
	const now = new Date();
	if (date.toDateString() === now.toDateString()) return time.format(date);
	return (date.getFullYear() === now.getFullYear() ? day : year).format(date);
}

/** A moment in full. */
export function fullDate(at: number): string {
	return full.format(new Date(at));
}

/** An address with its name: the address always shows, since a sender picks the name. */
export function shownAddress({ name, address }: MailAddress): string {
	return name === "" || name === address ? address : `${name} <${address}>`;
}

export function shownSize(bytes: number): string {
	if (bytes < 1_024) return `${bytes} B`;
	if (bytes < 1_024 * 1_024) return `${Math.round(bytes / 1_024)} KB`;
	return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`;
}

/** A field with its label above. */
export function Labelled({
	label,
	wide = false,
	children,
}: {
	readonly label: string;
	readonly wide?: boolean;
	readonly children: ReactNode;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the control is the child.
		<label className={wide ? `${styles.field} ${styles.wide}` : styles.field}>
			<span className={styles.label}>{label}</span>
			{children}
		</label>
	);
}

/** A choice among `options`, as the browser's own menu: it works the same on a phone. */
export function Choice<T extends string>({
	value,
	options,
	onChange,
	...rest
}: {
	readonly value: T;
	readonly options: readonly { readonly value: T; readonly label: string }[];
	readonly onChange: (value: T) => void;
	readonly disabled?: boolean;
	readonly name?: string;
	readonly "aria-label"?: string;
}) {
	return (
		<select
			{...rest}
			className={styles.select}
			value={value}
			onChange={(event) => {
				const picked = options.find((option) => option.value === event.currentTarget.value);
				if (picked !== undefined) onChange(picked.value);
			}}
		>
			{options.map((option) => (
				<option key={option.value} value={option.value}>
					{option.label}
				</option>
			))}
		</select>
	);
}

/**
 * What `load` answers, asked again whenever `key` changes; the last answer stays while the next is under way. A slow
 * answer never replaces a later one's.
 */
export function useLoaded<T>(
	load: (context: Context) => Promise<T>,
	key: string,
): { readonly value: T | undefined; readonly of: string | undefined; readonly error: string | undefined } {
	const { overlap } = useAction();
	const latest = useRef(load);
	latest.current = load;
	const [state, setState] = useState<{ of?: string; value?: T; error?: string }>({});
	useEffect(() => {
		let current = true;
		void overlap((context) => latest.current(context)).then((result) => {
			if (!current) return;
			setState((before) =>
				result.kind === "done" ? { of: key, value: result.value } : { ...before, error: result.error },
			);
		});
		return () => {
			current = false;
		};
	}, [key, overlap]);
	return { value: state.value, of: state.of, error: state.error };
}

/** A message's attachments, each a button that saves it. */
export function Attachments({
	files,
	disabled = false,
	onPick,
}: {
	readonly files: readonly { readonly index: number; readonly name: string; readonly size: number }[];
	readonly disabled?: boolean;
	readonly onPick: (index: number, name: string) => void;
}) {
	const { t } = useMessages(messages);
	if (files.length === 0) return null;
	return (
		<section aria-label={t("attachments")} className={styles.files}>
			<h3 className={styles.label}>{t("attachments")}</h3>
			{files.map(({ index, name, size }) => (
				<Button
					key={index}
					aria-label={t("downloadNamed", name)}
					className={styles.file}
					disabled={disabled}
					hierarchy="secondary"
					onClick={() => onPick(index, name)}
				>
					<span className={styles.fileName}>{name}</span>
					<span className={styles.quiet}>{shownSize(size)}</span>
				</Button>
			))}
		</section>
	);
}

const STATES = {
	draft: { text: "stateDraft", tone: "warning" },
	sending: { text: "stateSending", tone: "neutral" },
	sent: { text: "stateSent", tone: "positive" },
	failed: { text: "stateFailed", tone: "negative" },
	unknown: { text: "stateUnknown", tone: "warning" },
	rejected: { text: "stateRejected", tone: "neutral" },
} as const;

/** Where a draft stands, in a word. */
export function StateChip({ state }: Pick<DraftRow, "state">) {
	const { t } = useMessages(messages);
	const { text, tone } = STATES[state];
	return (
		<Chip.Root data-mail-draft-state={state} density="compact" semantic={tone} variant="soft">
			<Chip.Label>{t(text)}</Chip.Label>
		</Chip.Root>
	);
}

/** A header's line: its name and its value. Nothing without a value. */
export function HeaderLine({ label, value }: { readonly label: string; readonly value: string }) {
	if (value === "") return null;
	return (
		<div className={styles.header}>
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}

/** A list with nothing in it. */
export function Nothing({ title, hint }: { readonly title: string; readonly hint?: string }) {
	return (
		<div className={styles.nothing}>
			<Text>{title}</Text>
			{hint !== undefined && <p className={styles.quiet}>{hint}</p>}
		</div>
	);
}
