// The password check: which entries need a new secret and why, each opening its entry.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	type Access,
	ChoiceRow,
	ErrorLine,
	RowList,
	RowNote,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { type Audit, messages, type VaultKind } from "./contract.ts";
import styles from "./keepass.module.css";

const ISSUES = {
	reused: "issueReused",
	weak: "issueWeak",
	expired: "issueExpired",
	expiring: "issueExpiring",
	overdue: "issueOverdue",
	unprotected: "issueUnprotected",
} as const;

export function AuditList({
	use,
	onOpen,
	onClose,
}: {
	readonly use: Access<typeof VaultKind.contract, "use">;
	readonly onOpen: (uuid: string) => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(use);
	const { overlap } = action;
	const [found, setFound] = useState<Audit>();
	useEffect(() => {
		let current = true;
		void overlap((ctx) => use.audit(ctx)).then((result) => {
			if (current && result.kind === "done") setFound(result.value);
		});
		return () => {
			current = false;
		};
	}, [overlap, use]);
	return (
		<Stack align="stretch" data-keepass-audit gap="small">
			<div>
				<Button density="compact" hierarchy="tertiary" onClick={onClose}>
					{t("backAction")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
			{found === undefined ? (
				action.error === undefined ? (
					<RowNote>{t("searching")}</RowNote>
				) : null
			) : found.entries.length === 0 ? (
				<RowNote>{t("auditClean", found.checked)}</RowNote>
			) : (
				<>
					<RowNote>{t("auditFound", found.entries.length, found.checked, found.more)}</RowNote>
					<RowList>
						{found.entries.map(({ uuid, path, issues }) => (
							<ChoiceRow
								data={{ "data-keepass-issue": path }}
								end={
									<span className={styles.badges}>
										{issues.map((issue) => (
											<span className={styles.expired} key={issue}>
												{t(ISSUES[issue])}
											</span>
										))}
									</span>
								}
								Icon={undefined}
								key={uuid}
								name={path}
								onChoose={() => onOpen(uuid)}
							/>
						))}
					</RowList>
				</>
			)}
		</Stack>
	);
}
