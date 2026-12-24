import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// The transcript shows a tool without a card as its full name and its thing's id, so every tool needs one.

const pluginsDir = resolve(import.meta.dir, "plugins");
/** The plugins whose cards come from one table. */
const slugs = readdirSync(pluginsDir)
	.filter((slug) => {
		const cards = join(pluginsDir, slug, "cards.ts");
		return existsSync(cards) && readFileSync(cards, "utf8").includes("export function toolCards(");
	})
	.sort();

interface Card {
	readonly tool: string;
	readonly card: { describe(call: unknown): { kind: string; verb: unknown; object?: string } };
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

function call(args: Record<string, unknown>) {
	return { args: { kind: "object", value: args } };
}

describe("agent tool cards", () => {
	test("the plugins with cards are found", () => {
		expect(slugs).toEqual([
			"autoresearch",
			"browser",
			"drawio",
			"dream",
			"goals",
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
			for (const { card } of cards) expect(card.describe(call({})).object).toBeUndefined();
		});
	}

	test("a browser's card shows neither what may sign in at an address nor what was typed", async () => {
		const cards = await cardsOf("browser");
		const line = (tool: string, args: Record<string, unknown>) =>
			cards.find((card) => card.tool.endsWith(`__${tool}`))?.card.describe(call(args)).object;
		expect(line("open", { url: "https://ann:pw@shop.example/in?token=s3cret#t" })).toBe("https://shop.example/in");
		expect(line("type", { ref: "e4", text: "hunter2" })).toBeUndefined();
	});
});
