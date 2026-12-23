/**
 * Issue-to-plugin fuzzy matcher, label resolver, and maintainer notification formatter.
 *
 * Shared directly between `.github/workflows/triage-issues.yml` (`actions/github-script`)
 * and `triage-issue.test.ts` (`bun test`).
 */

export const TRIAGE_THRESHOLD = 10;

export const LABEL_COLOURS = [
	"0075ca",
	"e4e669",
	"d93f0b",
	"0e8a16",
	"5319e7",
	"b60205",
	"1d76db",
	"cc317c",
];

/**
 * Tokenizes freeform text into lowercase alphanumeric terms.
 * @param {string | null | undefined} input
 * @returns {string[]}
 */
export function tokenize(input) {
	return String(input ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.split(" ")
		.filter(Boolean);
}

/**
 * Escapes special regex metacharacters.
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Deterministic 6-hex label color from a plugin slug (matches piclaw-addons).
 * @param {string} slug
 * @returns {string}
 */
export function labelColorForSlug(slug) {
	const idx =
		String(slug)
			.split("")
			.reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % LABEL_COLOURS.length;
	return LABEL_COLOURS[idx];
}

/**
 * Merges shipped catalog entries (`catalog.json`) with optional planned roadmap entries
 * (`assets/icons/manifest.json`) so unshipped roadmap plugins still receive `plugin:<slug>` labels.
 *
 * @param {{ plugins?: Array<Record<string, any>> }} catalog
 * @param {{ icons?: Array<Record<string, any>> } | null} [iconManifest]
 */
export function buildTriageTargets(catalog, iconManifest = null) {
	const targets = [];
	const seen = new Set();

	for (const p of catalog?.plugins ?? []) {
		if (!p?.slug) continue;
		seen.add(p.slug);
		targets.push({
			slug: p.slug,
			pluginName: p.pluginName ?? `rcarmo.${p.slug}`,
			title: p.title ?? p.slug,
			description: p.description ?? "",
			tags: Array.isArray(p.tags) ? p.tags : [],
			owner: p.owner ?? null,
			contributors: Array.isArray(p.contributors) ? p.contributors : [],
			shipped: true,
		});
	}

	for (const item of iconManifest?.icons ?? []) {
		if (!item?.slug || item.slug === "brand" || seen.has(item.slug)) continue;
		seen.add(item.slug);
		targets.push({
			slug: item.slug,
			pluginName: item.pluginName ?? `rcarmo.${item.slug}`,
			title: item.title ?? item.slug,
			description: `${item.subtitle ?? ""} ${item.summary ?? ""}`.trim(),
			tags: item.tierLabel ? [String(item.tierLabel).toLowerCase()] : [],
			owner: null,
			contributors: [],
			shipped: false,
		});
	}

	return targets;
}

/**
 * Scores a single plugin candidate against an issue's title, body, and existing labels.
 *
 * Weights (aligned with `piclaw-addons`):
 *  - Explicit `plugin:<slug>` label already on issue: +100
 *  - Exact `pluginName` (`rcarmo.<slug>`) in text: +60
 *  - Exact `slug` word/path boundary match in text: +50
 *  - Slug token (`len > 2`): +10
 *  - Title token (`len > 2`): +6
 *  - Tag token (`len > 2`): +3
 *  - Description token (`len > 3`): +2
 */
export function scoreTarget(target, { title = "", body = "", labels = [] }) {
	const rawText = `${title ?? ""} ${body ?? ""}`.toLowerCase();
	const wordSet = new Set(tokenize(rawText));
	const labelNames = new Set(
		(labels ?? []).map((l) => (typeof l === "string" ? l.toLowerCase() : String(l?.name ?? "").toLowerCase())),
	);

	let s = 0;

	if (labelNames.has(`plugin:${target.slug.toLowerCase()}`)) {
		s += 100;
	}

	if (target.pluginName && rawText.includes(String(target.pluginName).toLowerCase())) {
		s += 60;
	}

	const slugLower = String(target.slug).toLowerCase();
	const exactSlugRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(slugLower)}(?:$|[^a-z0-9])`);
	if (exactSlugRe.test(rawText)) {
		s += 50;
	}

	const slugTokens = [...new Set(tokenize(target.slug))];
	const titleTokens = [...new Set(tokenize(target.title))].filter((t) => !slugTokens.includes(t));
	const tagTokens = [...new Set((target.tags ?? []).flatMap(tokenize))];
	const descTokens = [...new Set(tokenize(target.description))];

	for (const t of slugTokens) {
		if (t.length > 2 && wordSet.has(t)) s += 10;
	}
	for (const t of titleTokens) {
		if (t.length > 2 && wordSet.has(t)) s += 6;
	}
	for (const t of tagTokens) {
		if (t.length > 2 && wordSet.has(t)) s += 3;
	}
	for (const t of descTokens) {
		if (t.length > 3 && wordSet.has(t)) s += 2;
	}

	return s;
}

/**
 * Ranks all candidate plugins and returns the decision above `threshold`.
 */
export function triageIssue(targets, issue, threshold = TRIAGE_THRESHOLD) {
	const ranked = targets
		.map((plugin) => ({ plugin, score: scoreTarget(plugin, issue) }))
		.filter((x) => x.score > 0)
		.sort((a, b) => b.score - a.score || a.plugin.slug.localeCompare(b.plugin.slug));

	const top = ranked[0] ?? null;
	if (!top || top.score < threshold) {
		return { matched: false, top, ranked, labelName: null, comment: null, ownerLogin: null };
	}

	const plugin = top.plugin;
	const labelName = `plugin:${plugin.slug}`;
	const ownerLogin = plugin.owner?.login ? String(plugin.owner.login) : null;
	const comment = ownerLogin
		? formatTriageComment({
				plugin,
				ranked,
				issueAuthor: issue.author ?? "",
			})
		: null;

	return {
		matched: true,
		top,
		ranked,
		labelName,
		ownerLogin,
		comment,
	};
}

/**
 * Formats the issue triage notification comment (never self-pinging the issue author).
 */
export function formatTriageComment({ plugin, ranked, issueAuthor = "" }) {
	const owner = plugin.owner.login;
	const isSelf = owner.toLowerCase() === String(issueAuthor ?? "").toLowerCase();
	const mention = isSelf ? `${owner} (you filed this)` : `@${owner}`;

	const candidates = ranked
		.slice(0, 3)
		.map((x) => `\`${x.plugin.slug}\` (score: ${x.score})`)
		.join(", ");

	return [
		`👋 This issue looks like it may be related to the **\`${plugin.slug}\`** (\`${plugin.pluginName}\`) plugin.`,
		``,
		`Notifying the plugin maintainer: ${mention}`,
		``,
		`<details>`,
		`<summary>Matching details</summary>`,
		``,
		`Top candidates: ${candidates}`,
		``,
		`> If this is filed against the wrong plugin, please update the title/description`,
		`> or mention the correct plugin name.`,
		`</details>`,
	].join("\n");
}
