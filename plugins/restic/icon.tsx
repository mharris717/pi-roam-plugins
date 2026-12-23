// Generated theme-adaptive Pi Mosaic & Wire icon component for `restic` (see DESIGN.md).
import type { SVGProps } from "react";

export interface ResticIconProps extends SVGProps<SVGSVGElement> {
	readonly size?: number | string;
}

export function ResticIcon({ size = 20, ...props }: ResticIconProps) {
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
			data-restic-icon=""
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
				<polygon points="32,13 49,22.5 49,41.5 32,51 15,41.5 15,22.5" />
				<path d="M15 22.5L32 32L49 22.5M32 32V51" />
			</g>
			<polygon points="32,16.42 36.76,19.08 32,21.74 27.24,19.08" fill="var(--pmw-yellow, #DC9D26)" />
			<polygon points="38.12,19.84 42.88,22.5 38.12,25.16 33.36,22.5" fill="var(--pmw-coral, #E26B63)" />
			<polygon points="32,23.26 36.76,25.92 32,28.58 27.24,25.92" fill="var(--pmw-yellow, #DC9D26)" />
			<polygon points="18.06,27.63 22.82,30.29 22.82,35.61 18.06,32.95" fill="var(--pmw-blue, #3683AA)" />
			<polygon points="24.18,31.05 28.94,33.71 28.94,39.03 24.18,36.37" fill="var(--pmw-cyan, #45A3AE)" />
			<polygon points="18.06,34.47 22.82,37.13 22.82,42.45 18.06,39.79" fill="var(--pmw-green, #469B6E)" />
			<polygon points="24.18,37.89 28.94,40.55 28.94,45.87 24.18,43.21" fill="var(--pmw-blue, #3683AA)" />
			<polygon points="35.06,33.71 39.82,31.05 39.82,36.37 35.06,39.03" fill="var(--pmw-coral, #E26B63)" />
			<polygon points="41.18,30.29 45.94,27.63 45.94,32.95 41.18,35.61" fill="var(--pmw-green, #469B6E)" />
			<polygon points="35.06,40.55 39.82,37.89 39.82,43.21 35.06,45.87" fill="var(--pmw-yellow, #DC9D26)" />
		</svg>
	);
}
