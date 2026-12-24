// Small parts the pane's views share: a button that is an icon with its name in a tooltip, and a view's head.
import { Button, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { ChevronLeftIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import styles from "./images.module.css";
import { messages } from "./messages.ts";

/** An icon button named `label`, for a mouse in a tooltip too. */
export function ToolButton({
	label,
	onClick,
	disabled = false,
	children,
	name,
}: {
	readonly label: string;
	readonly onClick: () => void;
	readonly disabled?: boolean;
	readonly children: ReactNode;
	/** What tests and styles find it by. */
	readonly name: string;
}) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-label={label}
						className={styles.toolButton}
						data-images-tool={name}
						disabled={disabled}
						hierarchy="tertiary"
						onClick={onClick}
					/>
				}
			>
				{children}
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

/** The head of a view over the gallery: the way back, then `children`. */
export function ViewHead({ onBack, children }: { readonly onBack: () => void; readonly children?: ReactNode }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.head}>
			<Button
				data-images-back=""
				density="compact"
				hierarchy="tertiary"
				iconStart={<ChevronLeftIcon />}
				onClick={onBack}
			>
				{t("back")}
			</Button>
			{children}
		</div>
	);
}

/** A dashed box, the box tool's icon: Pi Roam's own icons have none. */
export function BoxIcon() {
	return (
		<svg aria-hidden="true" fill="none" height="1em" viewBox="0 0 24 24" width="1em">
			<rect height="16" stroke="currentColor" strokeDasharray="4 3" strokeWidth="2" width="16" x="4" y="4" />
		</svg>
	);
}
