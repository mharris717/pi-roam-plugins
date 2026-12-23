// Generated theme-adaptive Pi Mosaic & Wire icon component for `powertoys` (see DESIGN.md).
import type { SVGProps } from "react";

export interface PowertoysIconProps extends SVGProps<SVGSVGElement> {
	readonly size?: number | string;
}

export function PowertoysIcon({ size = 20, ...props }: PowertoysIconProps) {
	const named = props["aria-label"] != null || props["aria-labelledby"] != null;
	const rawSize = props.width ?? size;
	const numericSize = typeof rawSize === "number" ? rawSize : Number.parseFloat(String(rawSize));
	const compact = Number.isFinite(numericSize) && numericSize <= 24;
	return (
		<svg
			{...props}
			xmlns="http://www.w3.org/2000/svg"
			viewBox={compact ? "8 8 48 48" : "0 0 64 64"}
			width={rawSize}
			height={props.height ?? size}
			fill="none"
			role={props.role ?? (named ? "img" : undefined)}
			aria-hidden={props["aria-hidden"] ?? (named ? undefined : true)}
			focusable={props.focusable ?? "false"}
			data-powertoys-icon=""
		>
			{compact ? null : (
				<>
					<rect
						x="2"
						y="2"
						width="60"
						height="60"
						rx="14"
						fill="var(--pmw-bg, var(--semantic-color-background-surface, #F7F7F5))"
						stroke="var(--pmw-frame, var(--semantic-color-border-secondary, #D4D7DF))"
						strokeWidth="1.5"
					/>
					<path
						d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51"
						stroke="var(--pmw-frame, var(--semantic-color-border-secondary, #D4D7DF))"
						strokeWidth="1.2"
						strokeLinecap="round"
					/>
				</>
			)}
			<g
				stroke={
					compact
						? "var(--pmw-wire, currentColor)"
						: "var(--pmw-wire, var(--semantic-color-text-primary, #1D2330))"
				}
				strokeWidth={compact ? "2.2" : "1.8"}
				strokeLinecap="round"
				strokeLinejoin="round"
				fill="none"
			>
				<path d="M39.5 16.5A9.5 9.5 0 0 0 28.2 28.8L17.8 39.2A3.8 3.8 0 0 0 23.2 44.6L33.6 34.2A9.5 9.5 0 0 0 45.9 22.9L40.6 28.2L36.2 27.2L35.2 22.8Z" />
			</g>
			<rect x="16.5" y="16.5" width="4.5" height="4.5" rx="0.8" fill="var(--pmw-yellow, #DC9D26)" />
			<rect x="22" y="16.5" width="4.5" height="4.5" rx="0.8" fill="var(--pmw-coral, #E26B63)" />
			<rect x="16.5" y="22" width="4.5" height="4.5" rx="0.8" fill="var(--pmw-blue, #3683AA)" />
			<rect x="36" y="36" width="5" height="5" rx="0.8" fill="var(--pmw-coral, #E26B63)" />
			<rect x="42" y="36" width="5" height="5" rx="0.8" fill="var(--pmw-yellow, #DC9D26)" />
			<rect x="36" y="42" width="5" height="5" rx="0.8" fill="var(--pmw-blue, #3683AA)" />
			<rect x="42" y="42" width="5" height="5" rx="0.8" fill="var(--pmw-green, #469B6E)" />
		</svg>
	);
}
