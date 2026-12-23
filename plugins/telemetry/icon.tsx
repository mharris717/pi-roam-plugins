// Generated theme-adaptive Pi Mosaic & Wire icon component for `telemetry` (see DESIGN.md).
import type { SVGProps } from "react";

export interface TelemetryIconProps extends SVGProps<SVGSVGElement> {
	readonly size?: number | string;
}

export function TelemetryIcon({ size = 20, ...props }: TelemetryIconProps) {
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
			data-telemetry-icon=""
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
				<rect x="14" y="15" width="36" height="34" rx="4" />
				<line x1="20" y1="15" x2="20" y2="49" />
			</g>
			<rect x="23" y="20" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-blue, #3683AA)" />
			<rect x="28.8" y="20" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-blue, #3683AA)" />
			<rect x="34.6" y="20" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-cyan, #45A3AE)" />
			<rect x="28.8" y="25.8" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-yellow, #DC9D26)" />
			<rect x="34.6" y="25.8" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-yellow, #DC9D26)" />
			<rect x="40.4" y="25.8" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-yellow, #DC9D26)" />
			<rect x="34.6" y="31.6" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-coral, #E26B63)" />
			<rect x="40.4" y="31.6" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-coral, #E26B63)" />
			<rect x="23" y="37.4" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-green, #469B6E)" />
			<rect x="28.8" y="37.4" width="4.8" height="4.8" rx="0.8" fill="var(--pmw-green, #469B6E)" />
		</svg>
	);
}
