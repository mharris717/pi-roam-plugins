// Replacement for `pi.coding`'s `SessionHere` component token (`replaces: true`):
// returns `null` when `HideInvitePreference` is enabled and the session is solo (`others <= 0 && granted === 0`),
// so `.dockLine` collapses (`display: none`) and `--transcript-dock-overlap` drops to `0px` to maximise timeline space,
// while preserving full collaborator presence chips and Share sheets in shared sessions or when unchecked.

import { Chip, Tooltip } from "@earendil-works/elanor-react";
import type { PersonId, SessionId, ShareRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { messages as codingMessages } from "@earendil-works/pi-roam/v1/coding";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { SessionHere as HereList, SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	LockIcon,
	Share,
	SheetFrame,
	useHeld,
	useMe,
	useMessages,
	usePeople,
	useSheet,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { HideInvitePreference } from "./contract.ts";

const NAMED = 2;
const PRESENCE = ["count", "first"] as const;
const INFO = ["info"] as const;
const LIST = ["list"] as const;
const CURRENT = ["current"] as const;
const SHEET = "here";

function grantedHere(row: ShareRow, reader: PersonId | undefined): boolean {
	if (row.from !== null || row.owner) return false;
	return row.party.kind === "group" || (row.party.kind === "person" && row.party.person !== reader);
}

function usePlaceAccess(workspace: WorkspaceId, reader: PersonId | undefined) {
	const held = useWorkspace(workspace, INFO);
	const people = usePeople(workspace);
	const info = held.kind === "ready" ? held.held.data.info : undefined;
	const shares = held.kind === "ready" && held.held.can.share !== undefined;
	const rows = people.kind === "ready" ? people.rows : undefined;
	return useMemo(() => {
		if (info === undefined || rows === undefined) return undefined;
		return {
			private: info.present && info.private,
			count: rows.filter((row) => grantedHere(row, reader)).length,
			shares,
		};
	}, [info, rows, reader, shares]);
}

function ShareGlyph() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			focusable="false"
			stroke="currentColor"
			strokeWidth={78}
			viewBox="63 -876 834 897"
			xmlns="http://www.w3.org/2000/svg"
		>
			<circle cx={480} cy={-670} r={155} />
			<path d="M207.5-167.5H132.5A347.5 347.5 0 0 1 827.5-167.5H752.5" strokeLinecap="butt" strokeLinejoin="miter" />
			<path d="M480-340V5M307.5-167.5H652.5" strokeLinecap="butt" />
		</svg>
	);
}

function HereShare({ session, reader }: { readonly session: SessionId; readonly reader: PersonId | undefined }) {
	const hold = useHeld(HereList, { session }, LIST);
	const rows = hold.kind === "ready" ? hold.held.data.list.rows : undefined;
	const here = useMemo(
		() => new Set<PersonId>([...(reader === undefined ? [] : [reader]), ...(rows ?? []).map((row) => row.person)]),
		[rows, reader],
	);
	const refused = hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? hold.why : undefined;
	return (
		<>
			<ErrorLine text={refused} />
			<Share here={here} inSheet workspace={session} />
		</>
	);
}

export function PowertoysSessionHere({ session }: { readonly session: SessionId }) {
	const prefHold = useHeld(MyPreferences, { key: HideInvitePreference.name }, CURRENT);
	const hideInvite =
		prefHold.kind === "ready"
			? readPreferenceValue(HideInvitePreference, prefHold.held.data.current)
			: HideInvitePreference.default;

	const { t, locale } = useMessages(codingMessages);
	const presence = useHeld(SessionPresence, { session }, PRESENCE);
	const count = presence.kind === "ready" ? presence.held.data.count : 0;
	const first = presence.kind === "ready" ? presence.held.data.first : undefined;
	const me = useMe();
	const sheet = useSheet();
	const reader = me?.kind === "person" ? me.person : undefined;
	const access = usePlaceAccess(session, reader);
	const list = useMemo(() => new Intl.ListFormat(locale, { type: "conjunction" }), [locale]);

	const others = count - 1;
	const granted = access?.count ?? 0;
	const alone = others <= 0 && granted === 0;
	const standIn = alone && presence.kind === "ready" && access?.shares === true && !hideInvite;

	const named = (first ?? [])
		.filter((row) => row.person !== reader)
		.slice(0, NAMED)
		.map((row) => row.name);
	const rest = others - named.length;
	const crowded = others > NAMED;

	const label = [
		...(access?.private ? [t("accessPrivate")] : []),
		...(others > 0 ? [t("hereNamed", list.format(rest > 0 ? [...named, t("hereMore", rest)] : named), others)] : []),
		...(granted > 0 ? [t("accessShared", granted)] : []),
		...(standIn ? [t("hereShareSession")] : []),
	].join(" · ");

	return (
		<>
			{!alone || standIn ? (
				<Tooltip.Root>
					<Tooltip.Trigger
						render={
							<Chip.Root
								className="powertoys-session-here"
								data-coding-here={String(others)}
								data-coding-here-granted={String(granted)}
								data-coding-here-share={standIn ? "" : undefined}
								render={<button aria-label={label} onClick={() => sheet.open(SHEET)} type="button" />}
							/>
						}
					>
						{access?.private ? (
							<Chip.Icon data-coding-here-glyph="lock">
								<LockIcon />
							</Chip.Icon>
						) : null}
						{others > 0 ? (
							<span className="powertoys-here-part" data-coding-here-part="here">
								<span aria-hidden className="powertoys-here-live" data-coding-here-live="" />
								<span className="powertoys-here-names">{crowded ? named[0] : list.format(named)}</span>
								{crowded ? <span className="powertoys-here-rest">{t("hereRest", others - 1)}</span> : null}
							</span>
						) : granted > 0 ? (
							<span data-coding-here-part="access">{t("accessCount", granted)}</span>
						) : null}
						<Chip.Icon className="powertoys-here-glyph" data-coding-here-glyph="share">
							<ShareGlyph />
						</Chip.Icon>
					</Tooltip.Trigger>
					<Tooltip.Portal>
						<Tooltip.Positioner>
							<Tooltip.Popup>{label}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
			) : null}
			{sheet.isOpen(SHEET) ? (
				<SheetFrame onClose={sheet.close} title={t("hereShare")}>
					<HereShare reader={reader} session={session} />
				</SheetFrame>
			) : null}
		</>
	);
}
