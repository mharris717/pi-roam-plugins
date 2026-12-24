import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// The transcript shows a tool without a card as its full name and its thing's id, so every tool needs one.

const pluginsDir = resolve(import.meta.dir, "plugins");
const sourceOf = (slug: string) =>
	readdirSync(join(pluginsDir, slug))
		.filter((file) => /\.tsx?$/.test(file))
		.map((file) => readFileSync(join(pluginsDir, slug, file), "utf8"))
		.join("\n");
const withTools = readdirSync(pluginsDir)
	.filter((slug) => existsSync(join(pluginsDir, slug, "package.json")) && sourceOf(slug).includes("defineTool({"))
	.sort();
/** The plugins whose cards come from one table. */
const slugs = withTools.filter((slug) => {
	const cards = join(pluginsDir, slug, "cards.ts");
	return existsSync(cards) && readFileSync(cards, "utf8").includes("export function toolCards(");
});

interface Line {
	readonly kind: string;
	readonly verb: { readonly key?: string };
	readonly object?: string;
}

interface Card {
	readonly tool: string;
	readonly card: { describe(call: unknown): Line; running(call: unknown): Line };
}

/** The cards a plugin gives the page. */
async function cardsOf(slug: string): Promise<Card[]> {
	const { toolCards } = await import(join(pluginsDir, slug, "cards.ts"));
	// One array is contributed, and later cards are added to it.
	const contributed: Card[][] = [];
	toolCards({ contribute: (_registry: unknown, entries: Card[]) => contributed.push(entries) });
	return contributed.flat();
}

/** The last parts of the names of the tools a plugin's source defines. */
async function toolsOf(slug: string): Promise<string[]> {
	const dir = join(pluginsDir, slug);
	const names = readdirSync(dir)
		.filter((file) => file.endsWith(".ts"))
		.flatMap((file) => [
			...readFileSync(join(dir, file), "utf8").matchAll(
				/defineTool\(\{\s*name: (?:"([^"]+)"|agentTool\(\w+\.name, "([^"]+)"\))/g,
			),
		])
		.map((match) => (match[1] ?? match[2]) as string);
	if (slug === "portainer") {
		const { WORKFLOW_NAMES, workflowVerb } = await import(join(dir, "workflows.ts"));
		names.push(...WORKFLOW_NAMES.map(workflowVerb));
	}
	return names.map((name) => name.replaceAll("-", "_")).sort();
}

function call(args: Record<string, unknown>, more: object = {}) {
	return { status: "done", args: { kind: "object", value: args }, ...more };
}

/** The line of one of a plugin's tools for a call. */
async function lineOf(slug: string, tool: string, args: Record<string, unknown>, more: object = {}) {
	const found = (await cardsOf(slug)).find((card) => card.tool.endsWith(`__${tool}`));
	return found?.card.describe(call(args, more));
}

describe("agent tool cards", () => {
	test("every plugin with agent tools gives them cards", () => {
		expect(withTools.filter((slug) => !/\btoolCards?\(/.test(sourceOf(slug)))).toEqual([]);
	});

	test("the plugins with a table of cards are found", () => {
		expect(slugs).toEqual([
			"autoresearch",
			"browser",
			"drawio",
			"dream",
			"goals",
			"keepass",
			"mail",
			"notify",
			"portainer",
			"proxmox",
			"restic",
			"scheduler",
			"usage",
		]);
	});

	for (const slug of slugs) {
		test(`${slug} gives each of its tools one card`, async () => {
			const cards = await cardsOf(slug);
			const carded = cards.map(({ tool }) => tool.split("__").at(-1) as string).sort();
			expect(carded).toEqual(await toolsOf(slug));
			for (const { card } of cards) {
				const done = card.describe(call({}));
				const now = card.running(call({}));
				expect(done.object).toBeUndefined();
				expect(now.verb).not.toEqual(done.verb);
				// A call that waits for a person did nothing yet.
				expect(card.describe(call({}, { status: "parked" }))).toEqual(now);
			}
		});

		test(`${slug}'s cards name only arguments the tool takes`, () => {
			const rows = readFileSync(join(pluginsDir, slug, "cards.ts"), "utf8").matchAll(
				/^\t\["([\w-]+)", "\w+", messages\.message\("\w+"\), messages\.message\("\w+"\), "(\w+)"\],$/gm,
			);
			// Portainer's parameters are typed: its own tests cover them.
			if (slug === "portainer") return;
			const source = sourceOf(slug);
			for (const [, tool, key] of rows) {
				const from = source.search(new RegExp(`defineTool\\(\\{\\s*name: (agentTool\\(\\w+\\.name, )?"${tool}"`));
				const definition = source.slice(from, source.indexOf("execute:", from));
				const parameters = definition.slice(
					definition.indexOf("parameters:"),
					definition.indexOf("structuredOutputSchema:"),
				);
				const takes = parameters.includes("_FIELDS") ? `${parameters}${source}` : parameters;
				expect(`${tool} ${new RegExp(`\\b${key}\\b`).test(takes)}`).toBe(`${tool} true`);
				// The host keeps only the start of a finished script's arguments.
				expect(`${tool} ${/subject: [^\n]*/.exec(definition)?.[0].includes(key as string)}`).toBe(`${tool} true`);
			}
		});
	}

	test("a browser's card shows an address without what may sign in there, and nothing that was typed", async () => {
		const shown = async (url: string) => (await lineOf("browser", "open", { url }))?.object;
		expect(await shown("https://ann:pw@shop.example/in?token=s3cret#t")).toBe("https://shop.example/in");
		expect(await shown("http:///ann:pw@shop.example/in")).toBe("http://shop.example/in");
		expect(await shown("http://ann:p#w@shop.example/")).toBeUndefined();
		expect(await shown("javascript:alert(1)")).toBeUndefined();
		expect((await lineOf("browser", "make", { name: "Shop #3" }))?.object).toBe("Shop #3");
		expect((await lineOf("browser", "type", { ref: "e4", text: "hunter2" }))?.object).toBeUndefined();
	});

	test("a finished script's call keeps its name though its arguments were cut", async () => {
		const cut = { args: { kind: "cut", text: '{"title":"Back' }, subject: { title: "Backup done", held: false } };
		expect((await lineOf("notify", "send", {}, cut))?.object).toBe("Backup done");
	});

	test("a notification that was held back isn't said to be sent", async () => {
		const sent = await lineOf("notify", "send", { title: "Hi" }, { subject: { title: "Hi", held: false } });
		const held = await lineOf("notify", "send", { title: "Hi" }, { subject: { title: "Hi", held: true } });
		expect(held?.verb).not.toEqual(sent?.verb);
	});

	test("Portainer's cards name things, never ids", async () => {
		const shown = async (container: string) =>
			(await lineOf("portainer", "container_restart", { container }))?.object;
		expect(await shown("db2024")).toBe("db2024");
		expect(await shown("d377dabad37f")).toBeUndefined();
		expect(await shown("7")).toBeUndefined();
		const { subjectOf } = await import(join(pluginsDir, "portainer/shown-name.ts"));
		expect(subjectOf({ environment: 1, stack: "1" }, { deleted: "orders", id: 1 })).toEqual({ shown: "orders" });
		expect(subjectOf({ environment: "local", container: "web" }, undefined)).toEqual({ shown: "web" });
	});
});
