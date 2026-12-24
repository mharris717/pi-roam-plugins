// An icon button of the plugin's bars: named by its label, which its tooltip shows too.

import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import type { ReactNode } from "react";
import styles from "./browser.module.css";

/** A bar's button (see the file's head). */
export function PageButton({
	label,
	children,
	onClick,
	disabled,
	pressed,
	data,
}: {
	readonly label: string;
	readonly children: ReactNode;
	readonly onClick: () => void;
	readonly disabled?: boolean;
	readonly pressed?: boolean;
	readonly data: Readonly<Record<`data-${string}`, string>>;
}) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-label={label}
						aria-pressed={pressed}
						className={styles.button}
						disabled={disabled}
						hierarchy="tertiary"
						onClick={onClick}
						{...data}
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
