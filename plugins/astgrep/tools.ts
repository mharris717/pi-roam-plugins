// The agents' code tools, behind code mode in the namespace `rcarmo__astgrep__code`: a structural search, a scan by
// rules, and a rewrite that answers a preview unless told to write. Each runs ast-grep on the machine and in the folder
// the calling conversation works in, with the agents' own access there.

import { arr, bool, described, int, invalid, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { REWRITE_TOOL, SCAN_TOOL, SEARCH_TOOL } from "./contract.ts";
import { applyRewrite, type Command, type Found, find, type Match } from "./engine.ts";

/** The namespace's line in every request. */
export const CODE_DESCRIPTION =
	"Structural code tools (ast-grep): search code by syntax, scan it with lint rules, preview or apply rewrites " +
	"across many files.";

/** What `api("rcarmo__astgrep__code")` adds: ast-grep's pattern syntax. */
export const CODE_INSTRUCTIONS = `Patterns are code in the target language, matched on the syntax tree, so formatting does not matter.
- \`$NAME\` (capitals) matches one node, \`$$$NAME\` any number of nodes (arguments, statements), \`$_\` one node without capturing it. The same name twice must match the same code.
- A pattern must parse on its own. For a fragment (a class method, a JSON pair) give enough code around it and name the node kind to match with \`selector\`: pattern \`class A { $M() { $$$BODY } }\`, selector \`method_definition\`.
- \`rewrite\` text uses the pattern's names: pattern \`$A && $A()\`, rewrite \`$A?.()\`.
- Rules are YAML with \`id\`, \`language\`, \`rule\` and optionally \`severity\`, \`message\`, \`constraints\`, \`fix\`; separate several with \`---\`. Use them for relations (\`inside\`, \`has\`, \`not\`, \`any\`).
- \`language\` picks the files too: TypeScript is \`ts\` for .ts files and \`tsx\` for .tsx files, so search both.
- Files that git ignores and hidden files are skipped. Paths and globs are relative to the folder the conversation works in.
Preview a rewrite first, read the edits, then call it again with the same arguments and \`dryRun: false\`.`;

const DEFAULT_LIMIT = 100;

const TEXT_MAX = 20_000;
const Code = str({ min: 1, max: TEXT_MAX });
const Path = str({ min: 1, max: 4_096 });

/** Where every tool looks, and how much it answers. */
const SCOPE = {
	paths: opt(
		described(arr(Path, { max: 100 }), "Files or folders to read; left out, the folder the conversation works in."),
	),
	globs: opt(
		described(
			arr(Path, { max: 100 }),
			"Only files matching these globs; a leading `!` leaves files out (`!**/*.test.ts`).",
		),
	),
	limit: opt(
		described(
			int({ min: 1, max: 500 }),
			`The most matches to show (${DEFAULT_LIMIT} unless given); all are counted.`,
		),
	),
};

/**
 * A pattern's language, always asked for: without it ast-grep reads the pattern in every language it knows, and as
 * Markdown nearly any code matches ordinary text.
 */
const Language = described(
	str({ min: 1, max: 40 }),
	"The pattern's language, whose files are read: `ts` (.ts), `tsx` (.tsx), `js`, `py`, `rust`, `go`, `java`, `css` and " +
		"others; one call per language.",
);

/** How a pattern is read. */
const PATTERN = {
	selector: opt(
		described(str({ min: 1, max: 100 }), "The syntax node kind inside the pattern to match instead of all of it."),
	),
	strictness: opt(
		described(
			oneOf("cst", "smart", "ast", "relaxed", "signature", "template"),
			"How exactly to match; `smart` unless given, `relaxed` ignores comments.",
		),
	),
};

/** Where rules come from. */
const RULES = {
	rules: opt(described(Code, "Rules as YAML text, several separated by `---`.")),
	ruleFile: opt(described(Path, "A YAML file with rules.")),
	config: opt(described(Path, "A project's ast-grep configuration, such as `sgconfig.yml`.")),
	filter: opt(
		described(
			str({ min: 1, max: 500 }),
			"Only the rules whose id matches this regular expression; not with `ruleFile`.",
		),
	),
};

const Place = { file: str(), line: int(), column: int(), endLine: int(), endColumn: int() };
const Files = arr(obj({ file: str(), count: int() }));
const Captures = arr(obj({ name: str(), text: str() }));
const Totals = {
	files: described(Files, "Matches per file, at most 200 files."),
	fileCount: int(),
	truncated: described(bool(), "Matches or files were left out; the counts are of all of them."),
	warnings: arr(str()),
};

/** The three tools. */
export function codeTools(): readonly CodeModeTool[] {
	return [searchTool(), scanTool(), rewriteTool()];
}

function searchTool() {
	return defineTool({
		name: SEARCH_TOOL,
		description:
			"Finds code by syntax: every place `pattern` matches, whatever its formatting. Answers `{ total, matches, " +
			"files, fileCount, truncated, warnings }`; lines and columns start at 1, `captures` holds what the pattern's " +
			"`$NAME`s matched.",
		parameters: obj({
			pattern: described(Code, "Code to find, with `$NAME` for one node and `$$$NAME` for any number."),
			language: Language,
			...PATTERN,
			...SCOPE,
		}),
		structuredOutputSchema: obj({
			total: int(),
			matches: arr(obj({ ...Place, text: str(), captures: Captures })),
			...Totals,
		}),
		replay: "safe",
		execute: async (args, api, context) => {
			const found = await find(
				workingEnv(api.env),
				{ verb: "run", options: [...patternOptions(args), ...globOptions(args.globs)], paths: pathsOf(args.paths) },
				args.limit ?? DEFAULT_LIMIT,
				context,
			);
			return answered({
				total: found.total,
				matches: found.matches.map((match) => ({
					...placeOf(match),
					text: match.text,
					captures: match.captures.map(({ name, text }) => ({ name, text })),
				})),
				...totalsOf(found),
			});
		},
	});
}

function scanTool() {
	return defineTool({
		name: SCAN_TOOL,
		description:
			"Checks code against ast-grep lint rules: `rules` as YAML text, a `ruleFile`, or the project's own " +
			"`sgconfig.yml` when neither is given. Answers `{ total, rules, findings, files, fileCount, truncated, " +
			"warnings }`; a finding has `fix` when its rule can repair it (rewrite applies fixes). Changes nothing.",
		parameters: obj({ ...RULES, ...SCOPE }),
		structuredOutputSchema: obj({
			total: int(),
			rules: arr(obj({ rule: str(), severity: str(), count: int() })),
			findings: arr(
				obj({
					rule: str(),
					severity: str(),
					message: str(),
					note: str(),
					...Place,
					text: str(),
					fix: opt(str()),
				}),
			),
			...Totals,
		}),
		replay: "safe",
		execute: async (args, api, context) => {
			const found = await find(
				workingEnv(api.env),
				{ verb: "scan", options: [...ruleOptions(args), ...globOptions(args.globs)], paths: pathsOf(args.paths) },
				args.limit ?? DEFAULT_LIMIT,
				context,
			);
			return answered({
				total: found.total,
				rules: found.rules.map(({ rule, severity, count }) => ({ rule, severity, count })),
				findings: found.matches.map((match) => ({
					rule: match.rule?.id ?? "",
					severity: match.rule?.severity ?? "",
					message: match.rule?.message ?? "",
					note: match.rule?.note ?? "",
					...placeOf(match),
					text: match.text,
					...(match.edit === undefined ? {} : { fix: match.edit.after }),
				})),
				...totalsOf(found),
			});
		},
	});
}

function rewriteTool() {
	return defineTool({
		name: REWRITE_TOOL,
		description:
			"Previews a rewrite of code across files, and writes it only with `dryRun: false`. Give `pattern`, " +
			"`language` and `rewrite`, or rules that have a `fix` (`rules`, `ruleFile` or `config`). Answers `{ dryRun, changes, edits, " +
			"files, fileCount, truncated, warnings }`: `changes` counts the replacements (previewed, or written), `edits` " +
			"shows each one's code before and after. A match inside another match's replacement is shown but not counted: " +
			"run it again to reach nested code.",
		parameters: obj({
			pattern: opt(described(Code, "Code to replace, with `$NAME` for one node and `$$$NAME` for any number.")),
			rewrite: opt(
				described(str({ max: TEXT_MAX }), "What replaces a match, using the pattern's `$NAME`s; empty deletes it."),
			),
			language: opt(Language),
			...PATTERN,
			...RULES,
			...SCOPE,
			dryRun: opt(described(bool(), "true (the default) only previews; false writes the files.")),
		}),
		structuredOutputSchema: obj({
			dryRun: bool(),
			changes: int(),
			edits: arr(obj({ ...Place, before: str(), after: str(), rule: opt(str()) })),
			...Totals,
			files: described(Files, "Replacements per file, at most 200 files."),
		}),
		execute: async (args, api, context) => {
			const env = workingEnv(api.env);
			const command = rewriteCommand(args);
			const dryRun = args.dryRun ?? true;
			// Also before writing: it says what is about to change, and refuses what can't be read or is too broad.
			const found = await find(env, command, args.limit ?? DEFAULT_LIMIT, context);
			if (found.total > 0 && found.changes === 0) {
				throw invalid("args", "astgrep: the matching rules have no `fix`, so there is nothing to rewrite");
			}
			if (!dryRun && found.warnings.length > 0) {
				throw invalid("args", `astgrep: nothing was written, because of: ${found.warnings.join("; ")}`);
			}
			const changes = dryRun || found.changes === 0 ? found.changes : await applyRewrite(env, command, context);
			return answered({
				dryRun,
				changes,
				edits: found.matches.flatMap((match) =>
					match.edit === undefined
						? []
						: [
								{
									...placeOf(match),
									before: match.edit.before,
									after: match.edit.after,
									...(match.rule === undefined ? {} : { rule: match.rule.id }),
								},
							],
				),
				files: found.changedFiles.map(({ file, count }) => ({ file, count })),
				fileCount: found.changedFileCount,
				truncated: found.truncated,
				warnings: [...found.warnings],
			});
		},
	});
}

/** The environment a call runs in; refused in a conversation that works nowhere. */
function workingEnv(env: ExecutionEnv | undefined): ExecutionEnv {
	if (env === undefined) {
		throw invalid("args", "astgrep: this conversation works on no machine, so there is no code to read");
	}
	return env;
}

type PatternArgs = {
	readonly pattern?: string;
	readonly language?: string;
	readonly selector?: string;
	readonly strictness?: string;
};
type RuleArgs = {
	readonly rules?: string;
	readonly ruleFile?: string;
	readonly config?: string;
	readonly filter?: string;
};

/** A flag with its value joined to it, so a value starting with `-` is never read as a flag; none without a value. */
function flag(name: string, value: string | undefined): string[] {
	return value === undefined ? [] : [`--${name}=${value}`];
}

function patternOptions({ pattern, language, selector, strictness }: PatternArgs): string[] {
	return [
		...flag("pattern", pattern),
		...flag("lang", language),
		...flag("selector", selector),
		...flag("strictness", strictness),
	];
}

function ruleOptions({ rules, ruleFile, config, filter }: RuleArgs): string[] {
	if ([rules, ruleFile, config].filter((source) => source !== undefined).length > 1) {
		throw invalid("args", "astgrep: give one of `rules`, `ruleFile` and `config`");
	}
	if (ruleFile !== undefined && filter !== undefined) {
		throw invalid("args", "astgrep: `filter` doesn't work with `ruleFile`");
	}
	return [
		...flag("inline-rules", rules),
		...flag("rule", ruleFile),
		...flag("config", config),
		...flag("filter", filter),
	];
}

function globOptions(globs: readonly string[] | undefined): string[] {
	return (globs ?? []).flatMap((glob) => flag("globs", glob));
}

function pathsOf(paths: readonly string[] | undefined): readonly string[] {
	return paths === undefined || paths.length === 0 ? ["."] : paths;
}

/** A rewrite's command: by pattern, or by rules named explicitly (a project's fixes are never applied by default). */
function rewriteCommand(
	args: PatternArgs & RuleArgs & { readonly rewrite?: string; readonly paths?: string[]; readonly globs?: string[] },
): Command {
	const { pattern, rewrite, language, selector, strictness, rules, ruleFile, config, filter } = args;
	const common = globOptions(args.globs);
	const paths = pathsOf(args.paths);
	const byRules = [rules, ruleFile, config].some((source) => source !== undefined);
	if (pattern !== undefined && rewrite !== undefined && !byRules && filter === undefined) {
		if (language === undefined) throw invalid("args", "astgrep: say the pattern's `language` (`ts`, `tsx`, `py`)");
		return { verb: "run", options: [...patternOptions(args), ...flag("rewrite", rewrite), ...common], paths };
	}
	if (byRules && [pattern, rewrite, language, selector, strictness].every((each) => each === undefined)) {
		return { verb: "scan", options: [...ruleOptions(args), ...common], paths };
	}
	throw invalid(
		"args",
		"astgrep: give either `pattern` and `rewrite`, or rules with a `fix` (`rules`, `ruleFile` or `config`), not both",
	);
}

function placeOf({ file, line, column, endLine, endColumn }: Match) {
	return { file, line, column, endLine, endColumn };
}

function totalsOf({ files, fileCount, truncated, warnings }: Found) {
	return {
		files: files.map(({ file, count }) => ({ file, count })),
		fileCount,
		truncated,
		warnings: [...warnings],
	};
}
