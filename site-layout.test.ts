import { beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir);
const DOCS = join(ROOT, "docs");

function collectTextFiles(dir: string, acc: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) collectTextFiles(full, acc);
		else if (/\.(html|css|json|svg)$/i.test(entry)) acc.push(full);
	}
	return acc;
}

describe("static catalog site layout & copy hygiene", () => {
	beforeAll(() => {
		// Do not let a previous build hide a regression in the generator.
		const proc = Bun.spawnSync(["bun", "build.ts"], { cwd: ROOT, stderr: "inherit" });
		expect(proc.exitCode).toBe(0);
	});

	test("links every page to the current stylesheet digest", () => {
		const css = readFileSync(join(DOCS, "assets/style.css"), "utf8");
		const hash = createHash("sha256").update(css).digest("hex").slice(0, 10);
		expect(readFileSync(join(DOCS, `assets/style.${hash}.css`), "utf8")).toBe(css);
		for (const file of collectTextFiles(DOCS).filter((path) => path.endsWith(".html"))) {
			const href = relative(dirname(file), join(DOCS, "assets/style.css")).replaceAll("\\", "/");
			expect(readFileSync(file, "utf8")).toContain(`<link rel="stylesheet" href="${href}?v=${hash}"`);
		}
	});

	test("places the README lead and install block once above the article", () => {
		for (const slug of readdirSync(join(DOCS, "plugins"))) {
			const html = readFileSync(join(DOCS, "plugins", slug, "index.html"), "utf8");
			const lead = html.match(/<\/div>\s*<p class="hero-lead">([\s\S]*?)<\/p>/)?.[1];
			expect(lead).toBeTruthy();
			expect(html).toMatch(/<\/section>\s*<div class="cmd-box col-media">/);
			const article = html.split('<article class="prose">')[1].split("</article>")[0];
			expect(article).not.toContain(lead!);
			expect(article).not.toContain("pi-roam plugin install ");
		}
	});

	test("renders wide horizontal Pele diagrams with rounded boxes and orthogonal turns", () => {
		const css = readFileSync(join(DOCS, "assets/style.css"), "utf8");
		expect(css).toContain("--pele-radius: 8px;");
		expect(css).toMatch(/\.prose > \.diagram-wrap,[^{]*\{[^}]*var\(--col-media\)/);
		expect(css).toMatch(/\.diagram-wrap > svg\.pele\s*\{[^}]*width: 100%;[^}]*min-width: var\(--diagram-min\)/);
		for (const slug of [
			"autoresearch",
			"browser",
			"drawio",
			"editor",
			"images",
			"keepass",
			"portainer",
			"proxmox",
			"subscriptions",
			"telegram",
			"telemetry",
			"themes",
			"usage",
		]) {
			const html = readFileSync(join(DOCS, "plugins", slug, "index.html"), "utf8");
			const svg = html.match(/<figure class="diagram-wrap pele-diagram"[^>]*>(<svg [\s\S]*?<\/svg>)/)?.[1] ?? "";
			expect(svg).toContain('class="pele pele-flowchart"');
			expect(svg).toContain("rx:var(--_r)");
			expect(svg).not.toContain("<script");
			expect(html).not.toContain("language-mermaid");
			const [, width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? [];
			expect(Number(width)).toBeGreaterThan(Number(height));
			const edges = Array.from(svg.matchAll(/<g class="pele-edge"[^>]*><path d="([^"]+)"/g), (m) => m[1]);
			expect(edges.some((path) => path.includes("Q"))).toBe(true);
			for (const path of edges) {
				// Include quadratic control points: each run to and from a corner must be axis-aligned.
				const points = path
					.replace(/[MLQ]/g, " ")
					.trim()
					.split(/\s+/)
					.map((p) => p.split(",").map(Number));
				for (let i = 1; i < points.length; i++) {
					const [x, y] = points[i];
					expect(x === points[i - 1][0] || y === points[i - 1][1]).toBe(true);
				}
			}
		}
	});

	test("builds ./docs with centered prose, symmetric media/grid breakouts, and full-bleed header/footer", () => {
		const css = readFileSync(join(DOCS, "assets", "style.css"), "utf8");
		expect(css).toContain("--col-prose: 42rem;");
		expect(css).toContain("--col-media: 56rem;");
		expect(css).toContain("--col-wide: 68rem;");
		expect(css).toMatch(/\.topbar\s*\{[^}]*width:\s*100%/);
		expect(css).toMatch(/\.site-footer\s*\{[^}]*width:\s*100%/);
		expect(css).toMatch(/\.col-prose\s*\{[^}]*margin-inline:\s*auto/);
		expect(css).toMatch(/\.col-wide\s*\{[^}]*margin-inline:\s*auto/);
		expect(css).toContain(".prose > .table-wrap");
		expect(css).toContain(".prose > p:has(> a:only-child > img:only-child)");

		const indexHtml = readFileSync(join(DOCS, "index.html"), "utf8");
		expect(indexHtml).toContain('<header class="topbar">');
		expect(indexHtml).toContain('<section class="hero col-prose">');
		expect(indexHtml).toContain('<div class="toolbar col-wide">');
		expect(indexHtml).toContain('<footer class="site-footer">');

		const themesHtml = readFileSync(join(DOCS, "plugins", "themes", "index.html"), "utf8");
		expect(themesHtml).toContain('<section class="hero col-prose">');
		expect(themesHtml).toContain('<article class="prose"');
		expect(themesHtml).toContain('src="../../assets/screenshots/themes-dialog.png"');
	});

	test("keeps user-facing docs free of Kintsugi and PiClaw inside-baseball references", () => {
		const files = collectTextFiles(DOCS);
		expect(files.length).toBeGreaterThan(10);
		for (const file of files) {
			const content = readFileSync(file, "utf8");
			expect(content).not.toMatch(/kintsugi|piclaw/i);
		}
		const rootReadme = readFileSync(join(ROOT, "README.md"), "utf8");
		expect(rootReadme).not.toMatch(/kintsugi|piclaw/i);
	});
});
