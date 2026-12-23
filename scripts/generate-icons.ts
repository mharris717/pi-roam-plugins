#!/usr/bin/env bun
/**
 * Deterministic generator for the `pi-roam-plugins` "Pi Mosaic & Wire" SVG icon system.
 *
 * Emits:
 *  - `assets/icons/<slug>.svg` (brand + sample + 18 roadmap plugins)
 *  - `assets/icons/manifest.json` (metadata & Pi Roam manifest icon mapping)
 *  - `assets/icons/contact-sheet.svg` (5x4 visual reference sheet)
 *  - `plugins/<slug>/icon.svg` for every implemented plugin directory in `plugins/*`
 */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const TILE_BG = "#12161F";
export const TILE_STROKE = "#263246";
export const WIRE_STROKE = "#A8B8CE";

export const MOSAIC_PALETTE = {
	coral: "#F08F88",
	blue: "#4D9ABF",
	yellow: "#F1BE58",
	cyan: "#83CCD2",
	green: "#6AB98E",
	violet: "#A798D6",
	claw: "#E05A47",
} as const;

export type CellColor = keyof typeof MOSAIC_PALETTE;
export type TierId = "brand" | "starter" | "tier1" | "tier2" | "tier3" | "tier4" | "tier5";

export interface IconManifestItem {
	slug: string;
	title: string;
	pluginName: string | null;
	issueNumber: number | null;
	tier: TierId;
	tierLabel: string;
	roamManifestIcon: string | null;
	subtitle: string;
	summary: string;
	assetPath: string;
}

export const ICON_ITEMS: readonly IconManifestItem[] = [
	{
		slug: "brand",
		title: "pi-roam-plugins",
		pluginName: null,
		issueNumber: null,
		tier: "brand",
		tierLabel: "BRAND",
		roamManifestIcon: null,
		subtitle: "Catalog & Suite Mark",
		summary: "Suite emblem pairing a plugin socket wireframe with Pi Roam's 4x4 intro-blocks mosaic.",
		assetPath: "assets/icons/brand.svg",
	},
	{
		slug: "sample",
		title: "Sample Counter",
		pluginName: "rcarmo.sample",
		issueNumber: null,
		tier: "starter",
		tierLabel: "SEED",
		roamManifestIcon: "shapes",
		subtitle: "Reference Plugin",
		summary: "Starter reference plugin demonstrating a Pi Roam thing kind, live server state, React view, and automated tests.",
		assetPath: "assets/icons/sample.svg",
	},
	{
		slug: "scheduler",
		title: "Scheduler",
		pluginName: "rcarmo.scheduler",
		issueNumber: 1,
		tier: "tier1",
		tierLabel: "CORE",
		roamManifestIcon: "calendar_month",
		subtitle: "Cron & Durable Tasks",
		summary: "Cron expressions, interval timers, quiet-hour gates, and durable task dispatches across workspaces.",
		assetPath: "assets/icons/scheduler.svg",
	},
	{
		slug: "dream",
		title: "Dream",
		pluginName: "rcarmo.dream",
		issueNumber: 2,
		tier: "tier1",
		tierLabel: "CORE",
		roamManifestIcon: "neurology",
		subtitle: "Nightly Consolidation",
		summary: "Off-hours memory consolidation, transcript distillation, and durable workspace journal synthesis.",
		assetPath: "assets/icons/dream.svg",
	},
	{
		slug: "goals",
		title: "Goals",
		pluginName: "rcarmo.goals",
		issueNumber: 3,
		tier: "tier1",
		tierLabel: "CORE",
		roamManifestIcon: "task_alt",
		subtitle: "Goal Loops & Checks",
		summary: "Structured workspace objectives, acceptance rubrics, milestone checkpoints, and autonomous progress loops.",
		assetPath: "assets/icons/goals.svg",
	},
	{
		slug: "notify",
		title: "Notify",
		pluginName: "rcarmo.notify",
		issueNumber: 4,
		tier: "tier1",
		tierLabel: "CORE",
		roamManifestIcon: "bolt",
		subtitle: "Alerts & Quiet Hours",
		summary: "Multi-channel operator notifications, Web Push / webhook fan-out, priority routing, and quiet-hour suppression.",
		assetPath: "assets/icons/notify.svg",
	},
	{
		slug: "usage",
		title: "Usage",
		pluginName: "rcarmo.usage",
		issueNumber: 5,
		tier: "tier2",
		tierLabel: "OBS",
		roamManifestIcon: "monitoring",
		subtitle: "Tokens & Cost Burn",
		summary: "Per-provider token accounting, cache-hit efficiency, budget burn charts, and workspace cost rollups.",
		assetPath: "assets/icons/usage.svg",
	},
	{
		slug: "telemetry",
		title: "Telemetry",
		pluginName: "rcarmo.telemetry",
		issueNumber: 6,
		tier: "tier2",
		tierLabel: "OBS",
		roamManifestIcon: "steps",
		subtitle: "Turn & Tool Spans",
		summary: "Waterfall execution traces for agent turns, tool latency histograms, error rates, and OTLP export.",
		assetPath: "assets/icons/telemetry.svg",
	},
	{
		slug: "editor",
		title: "Editor",
		pluginName: "rcarmo.editor",
		issueNumber: 7,
		tier: "tier3",
		tierLabel: "STUDIO",
		roamManifestIcon: "code",
		subtitle: "Workspace Code IDE",
		summary: "Embedded CodeMirror 6 workspace file browser and multi-buffer code editor synchronized with agent edits.",
		assetPath: "assets/icons/editor.svg",
	},
	{
		slug: "office",
		title: "Office",
		pluginName: "rcarmo.office",
		issueNumber: 8,
		tier: "tier3",
		tierLabel: "STUDIO",
		roamManifestIcon: "description",
		subtitle: "DOCX · XLSX · PDF",
		summary: "Rich document, spreadsheet, and slide deck viewer plus structured extraction tools for DOCX, XLSX, PPTX, and PDF.",
		assetPath: "assets/icons/office.svg",
	},
	{
		slug: "drawio",
		title: "Draw.io",
		pluginName: "rcarmo.drawio",
		issueNumber: 9,
		tier: "tier3",
		tierLabel: "STUDIO",
		roamManifestIcon: "draw",
		subtitle: "Diagram Studio",
		summary: "Interactive `.drawio` / `.dio.svg` architecture diagram studio with live bidirectional agent XML editing.",
		assetPath: "assets/icons/drawio.svg",
	},
	{
		slug: "images",
		title: "Images",
		pluginName: "rcarmo.images",
		issueNumber: 10,
		tier: "tier3",
		tierLabel: "STUDIO",
		roamManifestIcon: "image",
		subtitle: "Mask & Inpaint Lab",
		summary: "Gallery, comparison loupe, brush mask canvas, and region-targeted image generation / inpainting workflow.",
		assetPath: "assets/icons/images.svg",
	},
	{
		slug: "proxmox",
		title: "Proxmox",
		pluginName: "rcarmo.proxmox",
		issueNumber: 11,
		tier: "tier4",
		tierLabel: "INFRA",
		roamManifestIcon: "computer",
		subtitle: "PVE Cluster & VMs",
		summary: "Proxmox VE cluster status dashboard, QEMU/LXC lifecycle controls, snapshot management, and safety-gated tools.",
		assetPath: "assets/icons/proxmox.svg",
	},
	{
		slug: "portainer",
		title: "Portainer",
		pluginName: "rcarmo.portainer",
		issueNumber: 12,
		tier: "tier4",
		tierLabel: "INFRA",
		roamManifestIcon: "layers",
		subtitle: "Docker & Stacks",
		summary: "Container fleet overview, Compose stack inspection, streaming container logs, and controlled stack redeploys.",
		assetPath: "assets/icons/portainer.svg",
	},
	{
		slug: "restic",
		title: "Restic",
		pluginName: "rcarmo.restic",
		issueNumber: 13,
		tier: "tier4",
		tierLabel: "INFRA",
		roamManifestIcon: "lock",
		subtitle: "Encrypted Backups",
		summary: "Encrypted Restic repository browser, snapshot diffing, retention policy checks, and verifiable restore drills.",
		assetPath: "assets/icons/restic.svg",
	},
	{
		slug: "browser",
		title: "Browser",
		pluginName: "rcarmo.browser",
		issueNumber: 14,
		tier: "tier4",
		tierLabel: "INFRA",
		roamManifestIcon: "public",
		subtitle: "CDP Automation",
		summary: "Managed Chromium CDP session controller, accessibility tree snapshots, visual viewport preview, and web actions.",
		assetPath: "assets/icons/browser.svg",
	},
	{
		slug: "telegram",
		title: "Telegram",
		pluginName: "rcarmo.telegram",
		issueNumber: 15,
		tier: "tier5",
		tierLabel: "BRIDGE",
		roamManifestIcon: "forum",
		subtitle: "Forum Topic Bridge",
		summary: "Bidirectional Telegram Bot & supergroup forum-topic bridge mapping threads cleanly to Pi Roam sessions.",
		assetPath: "assets/icons/telegram.svg",
	},
	{
		slug: "mail",
		title: "Mail",
		pluginName: "rcarmo.mail",
		issueNumber: 16,
		tier: "tier5",
		tierLabel: "BRIDGE",
		roamManifestIcon: "inbox",
		subtitle: "EML & Outbound Mail",
		summary: "Inbound `.eml` / IMAP triage thing view, attachment extraction, and human-approved outbound SMTP/API dispatch.",
		assetPath: "assets/icons/mail.svg",
	},
	{
		slug: "astgrep",
		title: "AST-Grep",
		pluginName: "rcarmo.astgrep",
		issueNumber: 17,
		tier: "tier5",
		tierLabel: "DEV",
		roamManifestIcon: "search",
		subtitle: "Structural AST Rewrite",
		summary: "Syntax-aware structural code search, rule linting, and previewable multi-file AST rewrites powered by ast-grep.",
		assetPath: "assets/icons/astgrep.svg",
	},
	{
		slug: "autoresearch",
		title: "Autoresearch",
		pluginName: "rcarmo.autoresearch",
		issueNumber: 18,
		tier: "tier5",
		tierLabel: "LAB",
		roamManifestIcon: "auto_awesome",
		subtitle: "Experiment Loops",
		summary: "Hypothesis-driven benchmark loops, metric scorecards, keep/revert branch gates, and experiment lab notebooks.",
		assetPath: "assets/icons/autoresearch.svg",
	},
];

export const TIER_HEX: Record<TierId, string> = {
	brand: MOSAIC_PALETTE.claw,
	starter: MOSAIC_PALETTE.cyan,
	tier1: MOSAIC_PALETTE.coral,
	tier2: MOSAIC_PALETTE.yellow,
	tier3: MOSAIC_PALETTE.blue,
	tier4: MOSAIC_PALETTE.green,
	tier5: MOSAIC_PALETTE.violet,
};

interface CellSpec {
	originX: number;
	originY: number;
	cellSize: number;
	cells: readonly (readonly [number, number, CellColor])[];
}

interface IconGeometrySpec {
	wire: readonly string[];
	groups: readonly CellSpec[];
}

export const ICON_SPECS: Record<string, IconGeometrySpec> = {
	brand: {
		wire: [
			`<rect x="14" y="14" width="36" height="36" rx="6"/>`,
			`<path d="M26 14V10M38 14V10M50 26H54M50 38H54"/>`,
		],
		groups: [
			{
				originX: 20,
				originY: 20,
				cellSize: 5,
				cells: [
					[0, 0, "coral"],
					[0, 1, "coral"],
					[0, 2, "coral"],
					[1, 0, "blue"],
					[1, 2, "coral"],
					[2, 0, "blue"],
					[2, 1, "blue"],
					[2, 3, "yellow"],
					[3, 0, "blue"],
					[3, 3, "yellow"],
				],
			},
		],
	},
	sample: {
		wire: [`<rect x="15" y="15" width="34" height="34" rx="5" stroke-dasharray="4 3"/>`],
		groups: [
			{
				originX: 23.5,
				originY: 23.5,
				cellSize: 5,
				cells: [
					[0, 1, "cyan"],
					[1, 0, "blue"],
					[1, 1, "coral"],
					[1, 2, "cyan"],
					[2, 1, "yellow"],
				],
			},
		],
	},
	scheduler: {
		wire: [
			`<circle cx="32" cy="33" r="17"/>`,
			`<path d="M27 12H37M32 12V16"/>`,
			`<polyline points="32,23 32,33 39,38"/>`,
		],
		groups: [
			{
				originX: 35,
				originY: 22,
				cellSize: 3.8,
				cells: [
					[0, 0, "coral"],
					[0, 1, "yellow"],
					[1, 0, "cyan"],
					[1, 1, "coral"],
				],
			},
		],
	},
	dream: {
		wire: [
			`<path d="M39 42.5C30.5 42.5 23.5 35.5 23.5 27C23.5 22.8 25.2 19 28 16.2C20.8 17.8 15.5 24.2 15.5 31.8C15.5 40.7 22.8 48 31.7 48C37.6 48 42.8 44.8 45.6 40.1C43.6 41.6 41.4 42.5 39 42.5Z"/>`,
		],
		groups: [
			{
				originX: 32,
				originY: 16,
				cellSize: 4.5,
				cells: [
					[0, 1, "yellow"],
					[1, 0, "coral"],
					[1, 2, "cyan"],
					[2, 1, "blue"],
				],
			},
		],
	},
	goals: {
		wire: [`<circle cx="32" cy="32" r="17"/>`, `<path d="M32 11V16M32 48V53M11 32H16M48 32H53"/>`],
		groups: [
			{
				originX: 23.5,
				originY: 23.5,
				cellSize: 5,
				cells: [
					[0, 1, "blue"],
					[1, 0, "cyan"],
					[1, 1, "coral"],
					[1, 2, "cyan"],
					[2, 1, "yellow"],
				],
			},
		],
	},
	notify: {
		wire: [
			`<path d="M29 16C22.5 16 18 21 18 27.5V38H40V27.5C40 21 35.5 16 29 16Z"/>`,
			`<path d="M14 38H44M25 42A4 4 0 0 0 33 42"/>`,
		],
		groups: [
			{
				originX: 37,
				originY: 14,
				cellSize: 4.5,
				cells: [
					[0, 1, "claw"],
					[0, 2, "yellow"],
					[1, 0, "coral"],
					[1, 1, "coral"],
				],
			},
		],
	},
	usage: {
		wire: [`<path d="M15 16V48H49"/>`, `<path d="M18 24L29 19L44 15" stroke-dasharray="2 3"/>`],
		groups: [
			{
				originX: 19,
				originY: 22,
				cellSize: 5,
				cells: [
					[3, 0, "blue"],
					[2, 1, "cyan"],
					[3, 1, "cyan"],
					[1, 2, "yellow"],
					[2, 2, "yellow"],
					[3, 2, "yellow"],
					[0, 3, "coral"],
					[1, 3, "coral"],
					[2, 3, "coral"],
					[3, 3, "coral"],
				],
			},
		],
	},
	telemetry: {
		wire: [`<rect x="14" y="15" width="36" height="34" rx="4"/>`, `<line x1="20" y1="15" x2="20" y2="49"/>`],
		groups: [
			{
				originX: 23,
				originY: 20,
				cellSize: 4.8,
				cells: [
					[0, 0, "blue"],
					[0, 1, "blue"],
					[0, 2, "cyan"],
					[1, 1, "yellow"],
					[1, 2, "yellow"],
					[1, 3, "yellow"],
					[2, 2, "coral"],
					[2, 3, "coral"],
					[3, 0, "green"],
					[3, 1, "green"],
				],
			},
		],
	},
	editor: {
		wire: [`<rect x="11" y="15" width="42" height="34" rx="4"/>`, `<line x1="11" y1="22" x2="53" y2="22"/>`],
		groups: [
			{
				originX: 16,
				originY: 26,
				cellSize: 2.8,
				cells: [
					[0, 2, "coral"],
					[1, 1, "coral"],
					[2, 0, "coral"],
					[3, 1, "coral"],
					[4, 2, "coral"],
					[0, 5, "yellow"],
					[1, 5, "yellow"],
					[2, 4, "yellow"],
					[3, 3, "yellow"],
					[4, 3, "yellow"],
					[0, 6, "blue"],
					[1, 7, "blue"],
					[2, 8, "blue"],
					[3, 7, "blue"],
					[4, 6, "blue"],
				],
			},
		],
	},
	office: {
		wire: [`<path d="M18 13H38L46 21V50H18V13Z"/>`, `<polyline points="38,13 38,21 46,21"/>`],
		groups: [
			{
				originX: 23,
				originY: 25,
				cellSize: 5,
				cells: [
					[0, 0, "coral"],
					[0, 1, "coral"],
					[0, 2, "blue"],
					[1, 0, "yellow"],
					[1, 1, "yellow"],
					[1, 2, "cyan"],
					[2, 0, "blue"],
					[2, 1, "cyan"],
					[2, 2, "green"],
				],
			},
		],
	},
	drawio: {
		wire: [`<path d="M32 23V34M21 34H43M21 34V39M43 34V39"/>`],
		groups: [
			{ originX: 26.5, originY: 14, cellSize: 5, cells: [[0, 0, "coral"], [0, 1, "coral"]] },
			{ originX: 15.5, originY: 40, cellSize: 5, cells: [[0, 0, "yellow"], [0, 1, "yellow"]] },
			{ originX: 37.5, originY: 40, cellSize: 5, cells: [[0, 0, "blue"], [0, 1, "cyan"]] },
		],
	},
	images: {
		wire: [`<rect x="14" y="16" width="36" height="32" rx="4"/>`, `<circle cx="23" cy="25" r="3.2"/>`],
		groups: [
			{
				originX: 20,
				originY: 29,
				cellSize: 4.5,
				cells: [
					[2, 0, "blue"],
					[1, 1, "cyan"],
					[2, 1, "blue"],
					[2, 2, "cyan"],
					[0, 3, "coral"],
					[1, 2, "coral"],
					[1, 3, "coral"],
					[1, 4, "yellow"],
					[2, 3, "coral"],
					[2, 4, "yellow"],
				],
			},
		],
	},
	proxmox: {
		wire: [
			`<rect x="14" y="14" width="36" height="14" rx="3"/>`,
			`<rect x="14" y="36" width="36" height="14" rx="3"/>`,
			`<path d="M26 28L38 36M38 28L26 36"/>`,
		],
		groups: [
			{ originX: 18, originY: 18.5, cellSize: 5, cells: [[0, 0, "coral"], [0, 1, "yellow"], [0, 2, "blue"]] },
			{ originX: 18, originY: 40.5, cellSize: 5, cells: [[0, 0, "green"], [0, 1, "cyan"], [0, 2, "blue"]] },
		],
	},
	portainer: {
		wire: [`<path d="M13 36H51L46 47H18L13 36Z"/>`, `<path d="M42 20V36M36 20H46"/>`],
		groups: [
			{
				originX: 17,
				originY: 17,
				cellSize: 5,
				cells: [
					[0, 1, "coral"],
					[0, 2, "yellow"],
					[1, 0, "blue"],
					[1, 1, "cyan"],
					[1, 2, "green"],
					[2, 0, "blue"],
					[2, 1, "cyan"],
					[2, 2, "yellow"],
				],
			},
		],
	},
	restic: {
		wire: [`<path d="M22 27V21A10 10 0 0 1 42 21V27"/>`, `<rect x="16" y="27" width="32" height="22" rx="4"/>`],
		groups: [
			{
				originX: 23.5,
				originY: 32.5,
				cellSize: 5,
				cells: [
					[0, 0, "green"],
					[0, 1, "yellow"],
					[0, 2, "green"],
					[1, 0, "cyan"],
					[1, 1, "coral"],
					[1, 2, "cyan"],
				],
			},
		],
	},
	browser: {
		wire: [
			`<rect x="13" y="15" width="38" height="34" rx="4"/>`,
			`<line x1="13" y1="23" x2="51" y2="23"/>`,
			`<polygon points="35,31 46,36 40.5,38.5 38,44"/>`,
		],
		groups: [
			{
				originX: 18,
				originY: 27,
				cellSize: 5,
				cells: [
					[0, 0, "coral"],
					[0, 1, "yellow"],
					[1, 0, "blue"],
					[1, 1, "cyan"],
					[2, 0, "blue"],
				],
			},
		],
	},
	telegram: {
		wire: [`<polygon points="14,30 49,16 39,48 29,37"/>`, `<line x1="29" y1="37" x2="49" y2="16"/>`],
		groups: [
			{
				originX: 15,
				originY: 39,
				cellSize: 4.5,
				cells: [
					[0, 0, "cyan"],
					[0, 1, "blue"],
					[1, 0, "coral"],
					[1, 1, "yellow"],
				],
			},
		],
	},
	mail: {
		wire: [`<rect x="13" y="18" width="38" height="28" rx="4"/>`, `<polyline points="14,19 32,33 50,19"/>`],
		groups: [
			{
				originX: 23.5,
				originY: 34,
				cellSize: 5,
				cells: [
					[0, 1, "coral"],
					[1, 0, "blue"],
					[1, 1, "yellow"],
					[1, 2, "cyan"],
				],
			},
		],
	},
	astgrep: {
		wire: [
			`<circle cx="40" cy="40" r="8.5"/>`,
			`<line x1="46" y1="46" x2="51" y2="51"/>`,
			`<path d="M28 22L20 34M31 22L36 32"/>`,
		],
		groups: [
			{ originX: 27, originY: 14, cellSize: 6, cells: [[0, 0, "coral"]] },
			{ originX: 15.5, originY: 35, cellSize: 5, cells: [[0, 0, "blue"], [0, 1, "cyan"]] },
			{ originX: 37.75, originY: 37.75, cellSize: 4.5, cells: [[0, 0, "yellow"]] },
		],
	},
	autoresearch: {
		wire: [
			`<path d="M26 14H38M29 14V23L19 43C18.2 44.8 19.5 47 21.5 47H42.5C44.5 47 45.8 44.8 45 43L35 23V14"/>`,
		],
		groups: [
			{
				originX: 24.2,
				originY: 31,
				cellSize: 4.5,
				cells: [
					[0, 1, "cyan"],
					[1, 0, "coral"],
					[1, 1, "yellow"],
					[1, 2, "violet"],
					[2, 0, "coral"],
					[2, 1, "coral"],
					[2, 2, "yellow"],
				],
			},
		],
	},
};

function fmtNum(n: number): string {
	return Number(n.toFixed(2)).toString();
}

function renderCellsXml(groups: readonly CellSpec[], indent = "  "): string {
	const rects: string[] = [];
	for (const g of groups) {
		const pitch = g.cellSize + 1;
		for (const [row, col, color] of g.cells) {
			const x = fmtNum(g.originX + col * pitch);
			const y = fmtNum(g.originY + row * pitch);
			const s = fmtNum(g.cellSize);
			rects.push(`${indent}<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="0.8" fill="${MOSAIC_PALETTE[color]}"/>`);
		}
	}
	return rects.join("\n");
}

export function renderMosaicIconInner(slug: string): string {
	const spec = ICON_SPECS[slug];
	if (!spec) throw new Error(`Unknown icon slug: ${slug}`);
	return [
		`  <rect x="2" y="2" width="60" height="60" rx="14" fill="${TILE_BG}" stroke="${TILE_STROKE}" stroke-width="1.5"/>`,
		`  <path d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51" stroke="${TILE_STROKE}" stroke-width="1.2" stroke-linecap="round"/>`,
		`  <g stroke="${WIRE_STROKE}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">`,
		...spec.wire.map((w) => `    ${w}`),
		`  </g>`,
		renderCellsXml(spec.groups, "  "),
	].join("\n");
}

export function renderMosaicIcon(slug: string): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">\n${renderMosaicIconInner(slug)}\n</svg>\n`;
}

/** Converts kebab-case SVG attributes inside an element string to React JSX camelCase. */
function svgElementToJsx(xml: string, indent: string): string {
	const jsx = xml
		.replaceAll("stroke-width=", "strokeWidth=")
		.replaceAll("stroke-linecap=", "strokeLinecap=")
		.replaceAll("stroke-linejoin=", "strokeLinejoin=")
		.replaceAll("stroke-dasharray=", "strokeDasharray=");
	return `${indent}${jsx}`;
}

export function renderPluginIconTsx(slug: string, componentName: string): string {
	const spec = ICON_SPECS[slug];
	if (!spec) throw new Error(`Unknown icon slug: ${slug}`);
	const wireLines = spec.wire.map((w) => svgElementToJsx(w, "\t\t\t\t")).join("\n");
	const cellLines = renderCellsXml(spec.groups, "\t\t\t");
	return `// Generated Pi Mosaic & Wire icon component for \`${slug}\` (see DESIGN.md).
import type { SVGProps } from "react";

export interface ${componentName}Props extends SVGProps<SVGSVGElement> {
	readonly size?: number | string;
}

export function ${componentName}({ size = "1em", ...props }: ${componentName}Props) {
	return (
		<svg
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 64 64"
			width={size}
			height={size}
			fill="none"
			aria-hidden="true"
			data-${slug}-icon=""
			{...props}
		>
			<rect x="2" y="2" width="60" height="60" rx="14" fill="${TILE_BG}" stroke="${TILE_STROKE}" strokeWidth="1.5" />
			<path
				d="M10 13V10H13M54 13V10H51M10 51V54H13M54 51V54H51"
				stroke="${TILE_STROKE}"
				strokeWidth="1.2"
				strokeLinecap="round"
			/>
			<g stroke="${WIRE_STROKE}" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
${wireLines.replaceAll("/>", " />")}
			</g>
${cellLines.replaceAll("/>", " />")}
		</svg>
	);
}
`;
}

function escapeXml(s: string): string {
	return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function renderContactSheet(): string {
	const W = 1240;
	const H = 980;
	const cols = 5;
	const cardW = 216;
	const cardH = 178;
	const gapX = 20;
	const gapY = 18;
	const startX = 40;
	const startY = 148;

	const cards = ICON_ITEMS.map((item, idx) => {
		const col = idx % cols;
		const row = Math.floor(idx / cols);
		const x = startX + col * (cardW + gapX);
		const y = startY + row * (cardH + gapY);
		const inner = renderMosaicIconInner(item.slug);
		const accent = TIER_HEX[item.tier];
		const issueText = item.issueNumber !== null ? `#${item.issueNumber}` : item.slug === "brand" ? "REPO" : "v0.1";

		return `  <g transform="translate(${x}, ${y})">
    <rect width="${cardW}" height="${cardH}" rx="14" fill="#13161C" stroke="#242936" stroke-width="1"/>
    <rect x="${cardW - 64}" y="12" width="52" height="86" rx="10" fill="#F7F7F5" stroke="#E2E4E9" stroke-width="1"/>
    <text x="${cardW - 38}" y="25" font-size="8.5" font-weight="700" fill="#64748B" text-anchor="middle" font-family="Inter, system-ui, sans-serif">LIGHT</text>
    <svg x="18" y="16" width="76" height="76" viewBox="0 0 64 64" fill="none">
${inner}
    </svg>
    <svg x="${cardW - 56}" y="31" width="36" height="36" viewBox="0 0 64 64" fill="none">
${inner}
    </svg>
    <svg x="${cardW - 48}" y="72" width="20" height="20" viewBox="0 0 64 64" fill="none">
${inner}
    </svg>
    <rect x="18" y="106" width="46" height="17" rx="4" fill="${accent}" fill-opacity="0.16"/>
    <text x="41" y="117.5" font-size="9.5" font-weight="700" fill="${accent}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(item.tierLabel)}</text>
    <text x="70" y="117.5" font-size="10.5" font-weight="600" fill="#6E7787" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeXml(issueText)}</text>
    <text x="18" y="141" font-size="14.5" font-weight="700" fill="#F3F4F6">${escapeXml(item.title)}</text>
    <text x="18" y="159" font-size="11" fill="#8B93A3">${escapeXml(item.subtitle)}</text>
  </g>`;
	}).join("\n");

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Inter, system-ui, -apple-system, sans-serif">
  <rect width="${W}" height="${H}" fill="#0B0E14"/>
  <rect x="40" y="32" width="${W - 80}" height="92" rx="16" fill="#12161F" stroke="#263246"/>
  <circle cx="72" cy="64" r="7" fill="${MOSAIC_PALETTE.coral}"/>
  <circle cx="92" cy="64" r="7" fill="${MOSAIC_PALETTE.yellow}"/>
  <circle cx="112" cy="64" r="7" fill="${MOSAIC_PALETTE.blue}"/>
  <circle cx="132" cy="64" r="7" fill="${MOSAIC_PALETTE.cyan}"/>
  <text x="156" y="69" font-size="22" font-weight="800" fill="#F8FAFC">Pi Mosaic &amp; Wire · Official Icon Asset Sheet</text>
  <text x="156" y="96" font-size="13" fill="#94A3B8">Precision 1.8px blueprint monoline + lit 1px-gapped Pi Home mosaic cells · @earendil-works/design-tokens</text>
  <text x="${W - 64}" y="68" font-size="11.5" font-weight="700" fill="#CBD5E1" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">20 ICONS · 76px / 36px / 20px</text>
  <text x="${W - 64}" y="92" font-size="11" fill="#64748B" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">rcarmo/pi-roam-plugins</text>
${cards}
</svg>\n`;
}

if (import.meta.main) {
	const repoRoot = resolve(import.meta.dir, "..");
	const iconsDir = join(repoRoot, "assets", "icons");
	mkdirSync(iconsDir, { recursive: true });

	for (const item of ICON_ITEMS) {
		writeFileSync(join(iconsDir, `${item.slug}.svg`), renderMosaicIcon(item.slug), "utf8");
	}

	const manifest = {
		version: 1,
		designSystem: "pi-mosaic-wire",
		palette: {
			tileBg: TILE_BG,
			tileStroke: TILE_STROKE,
			wireStroke: WIRE_STROKE,
			cells: MOSAIC_PALETTE,
		},
		icons: ICON_ITEMS,
	};
	writeFileSync(join(iconsDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
	writeFileSync(join(iconsDir, "contact-sheet.svg"), renderContactSheet(), "utf8");

	const pluginsDir = join(repoRoot, "plugins");
	if (existsSync(pluginsDir)) {
		for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
			if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
			if (ICON_SPECS[entry.name]) {
				writeFileSync(join(pluginsDir, entry.name, "icon.svg"), renderMosaicIcon(entry.name), "utf8");
			}
		}
	}

	console.log(`Generated ${ICON_ITEMS.length} Pi Mosaic & Wire icons + manifest.json + contact-sheet.svg`);
}
