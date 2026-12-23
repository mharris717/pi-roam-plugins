#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const REPO_SOURCE = "git:github.com/rcarmo/pi-roam-plugins";
const SITE_BASE = "https://rcarmo.github.io/pi-roam-plugins";

/** Packages provided by the Pi Roam host that must never appear in runtime dependencies. */
export const FORBIDDEN_HOST_PACKAGES = new Set([
	"@earendil-works/pi-roam",
	"@earendil-works/chord",
	"@earendil-works/pi-durable",
	"@earendil-works/pi-ai",
	"@earendil-works/pi-codemode",
	"@earendil-works/pi-mcp",
	"@earendil-works/pi-schema",
	"@earendil-works/design-tokens",
	"@earendil-works/elanor-code-themes",
	"@earendil-works/elanor-fonts",
	"@earendil-works/elanor-icons-react",
	"@earendil-works/elanor-markdown",
	"@earendil-works/elanor-react",
	"@base-ui/react",
	"react",
	"react-dom",
]);

export interface PluginManifest {
	name: string;
	version: string;
	title: string;
	description: string;
	icon?: string;
	requires?: string[];
	default?: "on" | "off";
}

export interface CatalogPerson {
	login: string;
	url: string;
}

export type RawPersonSpec = string | CatalogPerson;

export interface PluginPackageJson {
	name?: string;
	version?: string;
	description?: string;
	homepage?: string;
	dependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
	roam?: {
		owner?: RawPersonSpec;
		contributors?: RawPersonSpec[];
		tags?: string[];
	};
}

export interface CatalogEntry {
	slug: string;
	pluginName: string;
	packageName: string;
	title: string;
	version: string;
	description: string;
	icon?: string;
	iconSvg?: string;
	default: "on" | "off";
	path: string;
	facets: string[];
	requires: string[];
	tags: string[];
	compatibleVersions: string;
	homepage: string;
	install: {
		source: string;
		enable: string;
	};
	updatedAt: string;
	owner?: CatalogPerson;
	contributors?: CatalogPerson[];
}

export interface Catalog {
	version: 1;
	source: string;
	plugins: CatalogEntry[];
}

async function gitLastCommitDate(repoRoot: string, relPath: string): Promise<string | undefined> {
	try {
		const proc = Bun.spawn(["git", "log", "-1", "--format=%cs", "--", relPath], {
			cwd: repoRoot,
			stdout: "pipe",
			stderr: "pipe",
		});
		const out = (await new Response(proc.stdout).text()).trim();
		await proc.exited;
		return out || undefined;
	} catch {
		return undefined;
	}
}

async function assertNoSymlinksOrNpmrc(dir: string, relBase = ""): Promise<void> {
	const entries = await readdir(dir, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.name === "node_modules") continue;
		const full = join(dir, entry.name);
		const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
		if (entry.name === ".npmrc") {
			throw new Error(`Forbidden .npmrc found at ${rel}`);
		}
		const st = await lstat(full);
		if (st.isSymbolicLink()) {
			throw new Error(`Forbidden symlink found at ${rel}`);
		}
		if (st.isDirectory()) {
			await assertNoSymlinksOrNpmrc(full, rel);
		}
	}
}

function detectFacets(pluginDir: string): string[] {
	const facets: string[] = [];
	for (const kind of ["server", "worker", "web", "tui"]) {
		for (const ext of [".ts", ".tsx", ".js", ".mjs"]) {
			if (existsSync(join(pluginDir, `${kind}${ext}`)) || existsSync(join(pluginDir, "src", `${kind}${ext}`))) {
				facets.push(kind);
				break;
			}
		}
	}
	return facets;
}

const GITHUB_LOGIN_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const SINGLE_WORD_SLUG_RE = /^[a-z][a-z0-9]*$/;
const RAW_HTML_TAG_RE =
	/<\/?(?:picture|source|img|div|span|p|a|details|summary|table|thead|tbody|tr|td|th|br|hr|script|style|iframe|svg)\b/i;

/**
 * Pi Roam's `<Markdown>` renderer on the Plugins page renders pure CommonMark without
 * raw HTML pass-through (raw `<picture>` / `<img>` tags display as literal text).
 */
export function assertPureCommonMark(markdown: string, label: string): void {
	const withoutFences = markdown.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, "");
	const withoutInlineCode = withoutFences.replace(/`[^`\n]+`/g, "");
	const match = RAW_HTML_TAG_RE.exec(withoutInlineCode);
	if (match) {
		throw new Error(
			`${label}: raw HTML (${match[0]}...) is not supported in Pi Roam plugin Markdown; use pure CommonMark`,
		);
	}
}

function normalizePerson(raw: RawPersonSpec, contextLabel: string): CatalogPerson {
	if (typeof raw === "string") {
		const login = raw.trim().replace(/^@/, "");
		if (!GITHUB_LOGIN_RE.test(login)) {
			throw new Error(`${contextLabel}: invalid GitHub login "${raw}"`);
		}
		return { login, url: `https://github.com/${login}` };
	}
	if (raw && typeof raw === "object" && typeof raw.login === "string" && typeof raw.url === "string") {
		const login = raw.login.trim().replace(/^@/, "");
		const url = raw.url.trim();
		if (!GITHUB_LOGIN_RE.test(login) || !url.startsWith("https://")) {
			throw new Error(`${contextLabel}: invalid person object for "${raw.login}"`);
		}
		return { login, url };
	}
	throw new Error(`${contextLabel}: expected GitHub login string or { login, url }`);
}

export async function generateCatalog(repoRoot: string): Promise<Catalog> {
	const pluginsDir = join(repoRoot, "plugins");
	const catalogPath = join(repoRoot, "catalog.json");
	const existingDates = new Map<string, string>();
	const existingBySlug = new Map<string, Partial<CatalogEntry>>();

	if (existsSync(catalogPath)) {
		try {
			const prev = JSON.parse(await readFile(catalogPath, "utf8")) as Partial<Catalog>;
			for (const entry of prev.plugins ?? []) {
				if (entry.slug) {
					existingBySlug.set(entry.slug, entry);
				}
				if (entry.slug && entry.version && entry.updatedAt) {
					existingDates.set(`${entry.slug}@${entry.version}`, entry.updatedAt);
				}
			}
		} catch {
			// Ignore unreadable prior catalog during fresh generation
		}
	}

	const rootPkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as PluginPackageJson;
	for (const field of ["dependencies", "optionalDependencies"] as const) {
		for (const dep of Object.keys(rootPkg[field] ?? {})) {
			if (FORBIDDEN_HOST_PACKAGES.has(dep)) {
				throw new Error(`Root package.json lists host package "${dep}" in ${field}`);
			}
		}
	}

	const dirEntries = await readdir(pluginsDir, { withFileTypes: true });
	const slugs = dirEntries.filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name).sort();

	const plugins: CatalogEntry[] = [];
	const seenPluginNames = new Set<string>();
	const today = new Date().toISOString().slice(0, 10);

	for (const slug of slugs) {
		const pluginDir = join(pluginsDir, slug);
		await assertNoSymlinksOrNpmrc(pluginDir, `plugins/${slug}`);

		const manifestPath = join(pluginDir, "plugin.json");
		const pkgPath = join(pluginDir, "package.json");
		const readmePath = join(pluginDir, "README.md");
		const changelogPath = join(pluginDir, "CHANGELOG.md");

		if (!existsSync(manifestPath)) throw new Error(`plugins/${slug}: missing plugin.json`);
		if (!existsSync(pkgPath)) throw new Error(`plugins/${slug}: missing package.json`);
		if (!existsSync(readmePath)) throw new Error(`plugins/${slug}: missing README.md`);
		if (!existsSync(changelogPath)) throw new Error(`plugins/${slug}: missing CHANGELOG.md`);

		const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as PluginManifest;
		const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as PluginPackageJson;
		const readme = await readFile(readmePath, "utf8");
		const changelog = await readFile(changelogPath, "utf8");

		if (!SINGLE_WORD_SLUG_RE.test(slug)) {
			throw new Error(
				`plugins/${slug}: folder slug must be a single lowercase alphanumeric word (no hyphens) to avoid dashedNameWarning in Code Mode`,
			);
		}
		if (manifest.name !== `rcarmo.${slug}`) {
			throw new Error(
				`plugins/${slug}: plugin.json name ("${manifest.name}") must equal "rcarmo.${slug}"`,
			);
		}
		if (seenPluginNames.has(manifest.name)) {
			throw new Error(`Duplicate plugin name "${manifest.name}"`);
		}
		seenPluginNames.add(manifest.name);

		if (!manifest.version || manifest.version !== pkg.version) {
			throw new Error(
				`plugins/${slug}: plugin.json version (${manifest.version}) !== package.json version (${pkg.version})`,
			);
		}
		const expectedDefault = slug === "catalog" ? "on" : "off";
		if (manifest.default !== expectedDefault) {
			throw new Error(
				`plugins/${slug}: plugin.json must set "default": "${expectedDefault}"`,
			);
		}

		assertPureCommonMark(readme, `plugins/${slug}/README.md`);
		assertPureCommonMark(changelog, `plugins/${slug}/CHANGELOG.md`);
		const pluginDocsDir = join(pluginDir, "docs");
		if (existsSync(pluginDocsDir)) {
			for (const docEntry of await readdir(pluginDocsDir, { withFileTypes: true })) {
				if (docEntry.isFile() && docEntry.name.endsWith(".md")) {
					const docText = await readFile(join(pluginDocsDir, docEntry.name), "utf8");
					assertPureCommonMark(docText, `plugins/${slug}/docs/${docEntry.name}`);
				}
			}
		}

		const firstHeading = readme.split(/\r?\n/).find((line) => line.startsWith("# "));
		if (firstHeading !== `# ${manifest.title}`) {
			throw new Error(
				`plugins/${slug}: README.md H1 (${firstHeading ?? "missing"}) must match plugin.json title ("# ${manifest.title}")`,
			);
		}
		if (!changelog.includes(`## [${manifest.version}]`)) {
			throw new Error(`plugins/${slug}: CHANGELOG.md missing "## [${manifest.version}]" section`);
		}

		for (const field of ["dependencies", "optionalDependencies"] as const) {
			for (const dep of Object.keys(pkg[field] ?? {})) {
				if (FORBIDDEN_HOST_PACKAGES.has(dep)) {
					throw new Error(`plugins/${slug}/package.json lists host package "${dep}" in ${field}`);
				}
			}
		}

		const compatibleVersions = pkg.peerDependencies?.["@earendil-works/pi-roam"];
		if (!compatibleVersions) {
			throw new Error(`plugins/${slug}/package.json must declare peerDependencies["@earendil-works/pi-roam"]`);
		}

		const facets = detectFacets(pluginDir);
		if (facets.length === 0) {
			throw new Error(`plugins/${slug}: no facet file (server/worker/web/tui) found`);
		}

		const prevEntry = existingBySlug.get(slug) ?? {};
		const preservedDate = existingDates.get(`${slug}@${manifest.version}`);
		const updatedAt = preservedDate ?? (await gitLastCommitDate(repoRoot, `plugins/${slug}`)) ?? today;
		const hasIconSvg = existsSync(join(pluginDir, "icon.svg"));

		const owner =
			pkg.roam?.owner !== undefined
				? normalizePerson(pkg.roam.owner, `plugins/${slug}/package.json roam.owner`)
				: prevEntry.owner;

		let contributors: CatalogPerson[] | undefined;
		if (pkg.roam?.contributors !== undefined) {
			const seenLogins = new Set<string>(owner ? [owner.login.toLowerCase()] : []);
			contributors = [];
			for (const rawContributor of pkg.roam.contributors) {
				const person = normalizePerson(rawContributor, `plugins/${slug}/package.json roam.contributors`);
				const key = person.login.toLowerCase();
				if (!seenLogins.has(key)) {
					seenLogins.add(key);
					contributors.push(person);
				}
			}
			contributors.sort((a, b) => a.login.localeCompare(b.login));
		} else if (prevEntry.contributors !== undefined) {
			contributors = prevEntry.contributors;
		}

		plugins.push({
			slug,
			pluginName: manifest.name,
			packageName: pkg.name ?? `@rcarmo/pi-roam-plugin-${slug}`,
			title: manifest.title,
			version: manifest.version,
			description: manifest.description,
			...(manifest.icon ? { icon: manifest.icon } : {}),
			...(hasIconSvg ? { iconSvg: `plugins/${slug}/icon.svg` } : {}),
			default: manifest.default ?? "off",
			path: `plugins/${slug}`,
			facets,
			requires: [...(manifest.requires ?? [])].sort(),
			tags: [...new Set(pkg.roam?.tags ?? [])].sort(),
			compatibleVersions,
			homepage: pkg.homepage ?? `${SITE_BASE}/plugins/${slug}/`,
			install: {
				source: REPO_SOURCE,
				enable: `pi-roam plugin on ${manifest.name}`,
			},
			updatedAt,
			...(owner ? { owner } : {}),
			...(contributors !== undefined ? { contributors } : {}),
		});
	}

	return {
		version: 1,
		source: REPO_SOURCE,
		plugins,
	};
}

export function stableStringify(value: unknown): string {
	return `${JSON.stringify(value, null, 2)}\n`;
}

if (import.meta.main) {
	const repoRoot = resolve(import.meta.dir, "..");
	const catalogPath = join(repoRoot, "catalog.json");
	const writeMode = process.argv.includes("--write");
	const checkMode = process.argv.includes("--check");

	const nextText = stableStringify(await generateCatalog(repoRoot));
	if (writeMode) {
		await writeFile(catalogPath, nextText, "utf8");
		console.log(`Updated catalog.json (${JSON.parse(nextText).plugins.length} plugin(s))`);
	} else if (checkMode) {
		if (!existsSync(catalogPath)) {
			console.error("catalog.json is missing. Run: bun run sync:catalog");
			process.exit(1);
		}
		const currentText = await readFile(catalogPath, "utf8");
		if (currentText !== nextText) {
			console.error("catalog.json is out of date. Run: bun run sync:catalog");
			process.exit(1);
		}
		console.log("catalog.json is up to date.");
	} else {
		process.stdout.write(nextText);
	}
}
