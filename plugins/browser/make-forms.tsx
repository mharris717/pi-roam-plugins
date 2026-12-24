// The make forms: a managed browser's home page, and a remote display's address and password. The password is staged on
// the server as the person stops typing (`DisplayDraft`), so the make carries only its handle.

import { Field, Input, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type MakeProps,
	type MakeState,
	useAction,
	useHeld,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";
import { type BrowserInput, type DisplayInput, VNC_PORT } from "./contract.ts";
import { messages } from "./messages.ts";
import { DisplayDraft } from "./own.ts";
import { addressTyped } from "./page-input.ts";

/** A managed browser's form. */
export function BrowserMake({ onState, blocked, prefill }: MakeProps<BrowserInput>) {
	const { t } = useMessages(messages);
	const [home, setHome] = useState(prefill?.home ?? "");
	const url = addressTyped(home);
	useMakeState(
		onState,
		(): MakeState<BrowserInput> =>
			url === undefined
				? { kind: "missing", line: t("homeMissing") }
				: { kind: "ready", input: { home: url }, name: t("browserName", new URL(url).host) },
		[url, t],
	);
	return (
		<Field.Root invalid={home !== "" && url === undefined}>
			<Field.Label>{t("homeLabel")}</Field.Label>
			<Input
				autoCapitalize="off"
				autoComplete="off"
				data-browser-home=""
				disabled={blocked}
				inputMode="url"
				onValueChange={(next: string) => setHome(next)}
				placeholder={t("homePlaceholder")}
				spellCheck={false}
				value={home}
			/>
		</Field.Root>
	);
}

/** How long after the last key a password is staged. */
const STAGE_MS = 400;

const NOTHING = [] as const;

/** A remote display's form. */
export function DisplayMake({ workspace, onState, blocked, prefill }: MakeProps<DisplayInput>) {
	const { t } = useMessages(messages);
	const drafting = useHeld(DisplayDraft, { workspace }, NOTHING);
	const draft = drafting.kind === "ready" ? drafting.held : undefined;
	const staging = useAction(draft);
	const [host, setHost] = useState(prefill?.address?.host ?? "");
	const [port, setPort] = useState(prefill?.address === undefined ? "" : String(prefill.address.port));
	const [password, setPassword] = useState("");
	// The password staged last, with its handle: it counts only while it is still the one in the field.
	const [staged, setStaged] = useState<{ readonly password: string; readonly handle: string }>();
	const stage = useEffectEvent(async () => {
		if (draft === undefined) return;
		const answer = await staging.overlap((ctx) => draft.plain.stagePassword({ password }, ctx));
		if (answer.kind === "done") setStaged({ password, handle: answer.value.handle });
	});
	const ready = draft !== undefined;
	useEffect(() => {
		if (password === "" || !ready) return;
		const timer = setTimeout(() => void stage(), STAGE_MS);
		return () => clearTimeout(timer);
	}, [password, ready]);
	const name = host.trim();
	const title = name === "" ? name : t("displayName", name);
	const named = /^[A-Za-z0-9_.:-]+$/.test(name);
	const number = port.trim() === "" ? VNC_PORT : Number(port);
	const numbered = Number.isInteger(number) && number > 0 && number < 65_536;
	const handle = staged?.password === password ? staged.handle : undefined;
	useMakeState(onState, (): MakeState<DisplayInput> => {
		if (!named) return { kind: "missing", line: t("hostMissing"), name: title };
		if (!numbered) return { kind: "missing", line: t("portMissing"), name: title };
		const address = { host: name, port: number };
		if (password === "") return { kind: "ready", input: { address }, name: title };
		if (handle !== undefined) return { kind: "ready", input: { address, password: handle }, name: title };
		return drafting.kind === "unavailable"
			? { kind: "missing", line: drafting.why ?? t("draftUnavailable"), name: title }
			: { kind: "waiting", name: title };
	}, [name, title, named, number, numbered, password, handle, drafting, t]);
	return (
		<Stack align="stretch" gap="small">
			<Field.Root invalid={name !== "" && !named}>
				<Field.Label>{t("hostLabel")}</Field.Label>
				<Input
					autoCapitalize="off"
					autoComplete="off"
					data-display-host=""
					disabled={blocked}
					onValueChange={(next: string) => setHost(next)}
					placeholder={t("hostPlaceholder")}
					spellCheck={false}
					value={host}
				/>
			</Field.Root>
			<Field.Root invalid={!numbered}>
				<Field.Label>{t("portLabel")}</Field.Label>
				<Input
					data-display-port=""
					disabled={blocked}
					inputMode="numeric"
					onValueChange={(next: string) => setPort(next)}
					placeholder={String(VNC_PORT)}
					value={port}
				/>
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("passwordLabel")}</Field.Label>
				<Input
					autoComplete="off"
					data-display-password=""
					disabled={blocked}
					onValueChange={(next: string) => setPassword(next)}
					type="password"
					value={password}
				/>
				<Field.Description>{t("passwordNote")}</Field.Description>
			</Field.Root>
			<ErrorLine text={staging.error} />
		</Stack>
	);
}
