// English strings for `rcarmo.themes`.

import { themesPlugin } from "./plugin.ts";

export const messages = themesPlugin.messages({
	en: {
		paletteLabel: "Colour palette",
		paletteDescription: "Apply any of the 56 PiClaw colour palettes across UI surfaces, code blocks, and terminals.",
		tintLabel: "Default accent tint",
		tintDescription: "Override the accent colour while keeping Pi Roam's default light and dark surfaces.",
		sectionTitle: "Themes",
		sectionLead: "Choose from 56 colour palettes adapted from PiClaw, or tint the default Pi Roam appearance.",
		commandPalette: "Choose colour palette…",
		commandOpenGallery: "Open theme gallery…",
		filterLabel: "Filter palettes",
		filterPlaceholder: "Search by name or ID…",
		modeAll: "All",
		modeDark: "Dark",
		modeLight: "Light",
		modeAuto: "Auto",
		badgeAuto: "Auto",
		badgeDark: "Dark",
		badgeLight: "Light",
		badgeGlow: "Neon",
		badgeMono: "Mono",
		customTintHeading: "Default accent tint",
		customTintInputLabel: "Custom hex (#RRGGBB)",
		customTintApply: "Apply",
		customTintClear: "Reset tint",
		activeBadge: "Active",
	},
});
