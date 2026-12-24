// An agent's change as a person reads it before saying yes: the sentence, what it risks, and every argument in full.
import type { ChangeQuestion } from "./contract.ts";
import styles from "./proxmox.module.css";
import { details, headline, riskOf } from "./question.ts";

export function ChangeDescription({ input }: { readonly input: ChangeQuestion }) {
	const risk = riskOf(input);
	const lines = details(input);
	return (
		<span className={styles.question} data-proxmox-question="">
			<span>{headline(input)}</span>
			{risk === "" ? null : <span className={styles.risk}>{risk}</span>}
			{lines.length === 0 ? null : <code className={styles.arguments}>{lines.join("\n")}</code>}
		</span>
	);
}
