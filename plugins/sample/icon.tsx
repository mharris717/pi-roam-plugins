// Generated Pi Mosaic & Wire icon component for `sample` (see DESIGN.md).
import type { SVGProps } from "react";

export interface SampleIconProps extends SVGProps<SVGSVGElement> {
	readonly size?: number | string;
}

export function SampleIcon({ size = "1em", ...props }: SampleIconProps) {
	return (
		<svg
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 64 64"
			width={size}
			height={size}
			fill="none"
			aria-hidden="true"
			data-sample-icon=""
			{...props}
		>
			<rect x="2" y="2" width="60" height="60" rx="14" fill="#12161F" stroke="#263246" strokeWidth="1.5" />
			<path
				d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51"
				stroke="#263246"
				strokeWidth="1.2"
				strokeLinecap="round"
			/>
			<g stroke="#A8B8CE" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
				<rect x="15" y="15" width="34" height="34" rx="5" strokeDasharray="4 3" />
			</g>
			<rect x="29.5" y="23.5" width="5" height="5" rx="0.8" fill="#83CCD2" />
			<rect x="23.5" y="29.5" width="5" height="5" rx="0.8" fill="#4D9ABF" />
			<rect x="29.5" y="29.5" width="5" height="5" rx="0.8" fill="#F08F88" />
			<rect x="35.5" y="29.5" width="5" height="5" rx="0.8" fill="#83CCD2" />
			<rect x="29.5" y="35.5" width="5" height="5" rx="0.8" fill="#F1BE58" />
		</svg>
	);
}
