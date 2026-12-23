// A step's mark: a ring while pending, a half-filled circle in progress, a check once completed. Three shapes, so none
// is told apart by its color alone.

import type { StepStatus } from "./contract.ts";

export function StatusGlyph({ status }: { readonly status: StepStatus }) {
	return (
		<svg aria-hidden="true" data-plan-glyph={status} fill="none" height="20" viewBox="0 0 20 20" width="20">
			{status === "completed" ? (
				<>
					<circle cx="10" cy="10" fill="currentColor" r="8" />
					<path
						d="M6.4 10.3l2.4 2.4 4.8-5"
						stroke="var(--semantic-color-background-canvas)"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth="1.8"
					/>
				</>
			) : (
				<>
					<circle cx="10" cy="10" r="7.2" stroke="currentColor" strokeWidth="1.6" />
					{status === "in_progress" ? <path d="M10 5.4a4.6 4.6 0 0 1 0 9.2z" fill="currentColor" /> : null}
				</>
			)}
		</svg>
	);
}
