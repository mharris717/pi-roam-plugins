// The agents' code tools, behind code mode in the namespace `rcarmo__astgrep__code`: a structural search, a scan by
// rules, a rewrite that answers a preview unless told to write, and a look at how a snippet is read. Each runs ast-grep on the machine and in the folder
// the calling conversation works in, with the agents' own access there.

import { arr, bool, described, int, invalid, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { INSPECT_TOOL, REWRITE_TOOL, SCAN_TOOL, SEARCH_TOOL } from "./contract.ts";
import { applyRewrite, type Command, type Found, find, inspect, type Match } from "./engine.ts";

/** The namespace's line in every request. */
export const CODE_DESCRIPTION =
	"Structural code tools (ast-grep): search code by syntax, scan it with lint rules, preview or apply rewrites " +
	"across many files, try patterns on sample code.";

/** What `api("rcarmo__astgrep__code")` adds: ast-grep's pattern syntax. */
export const CODE_INSTRUCTIONS = `Patterns are code in the target language, matched on the syntax tree, so formatting does not matter.
- \`$NAME\` (capitals) matches one node, \`$$$NAME\` any number of nodes (arguments, statements), \`$_\` one node without capturing it. The same name twice must match the same code.
- Use an ordinary text search for plain text, comments and words inside strings.
- A pattern must parse on its own. For a fragment (a class method, a JSON pair) give enough code around it and name the node kind to match with \`selector\`: pattern \`class A { $M() { $$$BODY } }\`, selector \`method_definition\`.
- \`rewrite\` text uses the pattern's names: pattern \`$A && $A()\`, rewrite \`$A?.()\`.
- A name does not work inside a string or as part of a word: \`"$PATH"\` and \`use$HOOK\` match only that text. Capture the whole node and filter it with a rule's \`constraints\` (\`regex\`).
- Python patterns leave out the final colon (\`class $NAME\`).
- For any function give only its start: \`function $F\`, \`def $F\`, \`func $F\`, \`fn $F\`. Written out with a body it matches only functions with the same parts: a return type needs \`function $F($$$ARGS): $R { $$$BODY }\`.
- Rules are YAML with \`id\`, \`language\`, \`rule\` and optionally \`severity\`, \`message\`, \`constraints\`, \`fix\`; separate several with \`---\`. Use them for relations (\`inside\`, \`has\`, \`not\`, \`any\`); \`inside\` and \`has\` look only one level away unless they say \`stopBy: end\`.
- \`language\` picks the files too: TypeScript is \`ts\` for .ts files and \`tsx\` for .tsx files, so search both.
- Files that git ignores and hidden files are skipped. Paths and globs are relative to the folder the conversation works in.
When nothing matches, or before a rule with relations, call \`inspect\` with a few lines of the real code: it shows the node kinds and what the pattern or rules match there. Then try \`strictness: "relaxed"\` or a simpler pattern.
Preview a rewrite first, read the edits, then call it again with the same arguments, \`dryRun: false\` and \`expect\` set to the preview's \`changes\`. Matching knows syntax, not types: run the project's checks afterwards.`;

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
	"The pattern's language; only its files are read: `ts` (.ts, not .tsx), `tsx` (.tsx), `js`, `py`, `rust`, `go`, `java`, " +
		"`css` and others; one call per language.",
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

const PlaceInCode = { line: int(), column: int(), endLine: int(), endColumn: int() };
const Place = { file: str(), ...PlaceInCode };
const Files = arr(obj({ file: str(), count: int() }));
const Captures = arr(obj({ name: str(), text: str() }));
const Totals = {
	files: described(Files, "Matches per file, at most 200 files."),
	fileCount: int(),
	scannedFiles: opt(described(int(), "The files read, matching or not.")),
	truncated: described(bool(), "Matches or files were left out; the counts are of all of them."),
	warnings: arr(str()),
};

/** The four tools. */
export function codeTools(): readonly CodeModeTool[] {
	return [searchTool(), scanTool(), rewriteTool(), inspectTool()];
}

function searchTool() {
	return defineTool({
		name: SEARCH_TOOL,
		description:
			"Finds code by syntax: `console.log($$$ARGS)` as `pattern` finds every such call, whatever its formatting. " +
			"Answers `{ total, matches, files, fileCount, scannedFiles, truncated, warnings, hint }`; lines and columns start at 1, `captures` holds " +
			"what the pattern's `$NAME`s matched, `hint` says what to try when nothing did.",
		parameters: obj({
			pattern: described(
				Code,
				"Code to find, not a regular expression: `$NAME` is any one node, `$$$NAME` any number.",
			),
			language: Language,
			...PATTERN,
			...SCOPE,
			context: opt(
				described(
					int({ min: 0, max: 20 }),
					"Lines to show before and after each match, in its `lines`; 0 shows its whole lines.",
				),
			),
		}),
		structuredOutputSchema: obj({
			total: int(),
			matches: arr(obj({ ...Place, text: str(), lines: opt(str()), captures: Captures })),
			...Totals,
			hint: opt(str()),
		}),
		replay: "safe",
		execute: async (args, api, context) => {
			const found = await findCode(
				args,
				workingEnv(api.env),
				{
					verb: "run",
					options: [
						...patternOptions(args),
						...flag("context", args.context === undefined ? undefined : String(args.context)),
						...globOptions(args.globs),
					],
					paths: pathsOf(args.paths),
				},
				args.limit ?? DEFAULT_LIMIT,
				context,
			);
			return answered({
				total: found.total,
				matches: found.matches.map((match) => ({
					...placeOf(match),
					text: match.text,
					...(args.context === undefined ? {} : { lines: match.lines }),
					captures: match.captures.map(({ name, text }) => ({ name, text })),
				})),
				...totalsOf(found),
				...(found.total === 0 ? { hint: hintFor(args, found.scannedFiles) } : {}),
			});
		},
	});
}

function scanTool() {
	return defineTool({
		name: SCAN_TOOL,
		description:
			"Checks code against ast-grep lint rules, such as one with `rule: {pattern: console.log($$$ARGS)}`: `rules` as " +
			"YAML text, a `ruleFile`, or the project's own `sgconfig.yml` when neither is given. Answers `{ total, rules, findings, files, fileCount, truncated, " +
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
			"Previews a rewrite of code across files, such as `console.log($$$ARGS)` to `logger.debug($$$ARGS)`, and writes it " +
			"only with `dryRun: false`. Give `pattern`, " +
			"`language` and `rewrite`, or rules that have a `fix` (`rules`, `ruleFile` or `config`). Answers `{ dryRun, changes, edits, " +
			"files, fileCount, truncated, warnings, hint }`: `changes` counts the replacements (previewed, or written), `edits` " +
			"shows each one's code before and after. A match inside another match's replacement is shown but not counted: " +
			"run it again to reach nested code.",
		parameters: obj({
			pattern: opt(
				described(
					Code,
					"Code to replace, not a regular expression: `$NAME` is any one node, `$$$NAME` any number.",
				),
			),
			rewrite: opt(
				described(str({ max: TEXT_MAX }), "What replaces a match, using the pattern's `$NAME`s; empty deletes it."),
			),
			language: opt(Language),
			...PATTERN,
			...RULES,
			...SCOPE,
			dryRun: opt(described(bool(), "true (the default) only previews; false writes the files.")),
			expect: opt(
				described(
					int({ min: 0 }),
					"The `changes` a preview answered: nothing is written when the code now has another number of them.",
				),
			),
		}),
		structuredOutputSchema: obj({
			dryRun: bool(),
			changes: int(),
			edits: arr(obj({ ...Place, before: str(), after: str(), rule: opt(str()) })),
			...Totals,
			files: described(Files, "Replacements per file, at most 200 files."),
			hint: opt(str()),
		}),
		execute: async (args, api, context) => {
			const env = workingEnv(api.env);
			const command = rewriteCommand(args);
			const dryRun = args.dryRun ?? true;
			const { pattern, language } = args;
			const byPattern = pattern !== undefined && language !== undefined ? { pattern, language } : undefined;
			// Also before writing: it says what is about to change, and refuses what can't be read or is too broad.
			const found = await findCode(byPattern, env, command, args.limit ?? DEFAULT_LIMIT, context);
			if (found.total > 0 && found.changes === 0) {
				throw invalid("args", "astgrep: the matching rules have no `fix`, so there is nothing to rewrite");
			}
			if (!dryRun && found.doubts.length > 0) {
				throw invalid("args", `astgrep: nothing was written, because of: ${found.doubts.join("; ")}`);
			}
			if (args.expect !== undefined && args.expect !== found.changes) {
				throw invalid(
					"args",
					`astgrep: nothing was written: there are ${found.changes} changes now, not ${args.expect}; preview again`,
				);
			}
			const applied = dryRun || found.changes === 0 ? found.changes : await applyRewrite(env, command, context);
			const warnings = [...found.warnings];
			if (applied === undefined) {
				warnings.push("ast-grep didn't say how many changes it wrote; `changes` is what the preview counted");
			}
			return answered({
				dryRun,
				changes: applied ?? found.changes,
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
				...(found.scannedFiles === undefined ? {} : { scannedFiles: found.scannedFiles }),
				truncated: found.truncated,
				warnings,
				...(found.total > 0 ? {} : { hint: hintFor(byPattern, found.scannedFiles) }),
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

function inspectTool() {
	return defineTool({
		name: INSPECT_TOOL,
		description:
			"Shows how ast-grep reads a snippet of `code`, and tries a `pattern` (such as `console.log($$$ARGS)`) or `rules` on " +
			"it, touching no project file. " +
			"Answers `{ tree, truncated, pattern, total, matches, warnings }`: `tree` names every node's kind, field and place " +
			"(an `ERROR` node is code that doesn't parse), `pattern` how the pattern is read. Use it when a pattern matches " +
			"nothing, or to test a rule before a scan.",
		parameters: obj({
			code: described(Code, "A few lines of code to read, as in the files to match."),
			language: described(str({ min: 1, max: 40 }), "The code's language, which the rules must have too."),
			pattern: opt(described(Code, "A pattern to try on the code: code itself, not a regular expression.")),
			...PATTERN,
			rules: opt(described(Code, "Rules as YAML text to try on the code instead of a pattern.")),
		}),
		structuredOutputSchema: obj({
			tree: str(),
			truncated: described(bool(), "The tree or the matches were cut."),
			pattern: opt(str()),
			total: opt(int()),
			matches: opt(arr(obj({ ...PlaceInCode, text: str(), captures: Captures, rule: opt(str()), fix: opt(str()) }))),
			warnings: arr(str()),
		}),
		replay: "safe",
		execute: async ({ code, language, pattern, selector, strictness, rules }, api, context) => {
			if (pattern !== undefined && rules !== undefined) {
				throw invalid("args", "astgrep: give either a `pattern` or `rules` to try, not both");
			}
			if (pattern === undefined && (selector !== undefined || strictness !== undefined)) {
				throw invalid("args", "astgrep: `selector` and `strictness` say how to read a `pattern`: give one");
			}
			const options =
				pattern === undefined ? undefined : patternOptions({ pattern, language, selector, strictness });
			const command =
				options !== undefined
					? ({ verb: "run", options } as const)
					: rules !== undefined
						? ({ verb: "scan", options: ruleOptions({ rules }) } as const)
						: undefined;
			const { found, ...read } = await inspect(
				workingEnv(api.env),
				{
					code,
					language,
					...(options === undefined ? {} : { pattern: options }),
					...(command === undefined ? {} : { command }),
				},
				DEFAULT_LIMIT,
				context,
			);
			return answered({
				tree: read.tree,
				truncated: read.treeCut || (found?.truncated ?? false),
				...(read.pattern === undefined ? {} : { pattern: read.pattern }),
				...(found === undefined
					? {}
					: {
							total: found.total,
							matches: found.matches.map(({ line, column, endLine, endColumn, text, captures, rule, edit }) => ({
								line,
								column,
								endLine,
								endColumn,
								text,
								captures: captures.map((capture) => ({ name: capture.name, text: capture.text })),
								...(rule === undefined ? {} : { rule: rule.id }),
								...(edit === undefined ? {} : { fix: edit.after }),
							})),
						}),
				warnings: [...(found?.warnings ?? [])],
			});
		},
	});
}

/**
 * What to try when a pattern, or a rewrite's rules (without one), found nothing: the likeliest reason its pattern or
 * files show, then `inspect`.
 */
function hintFor(by: ByPattern | undefined, scannedFiles: number | undefined): string {
	if (by === undefined) {
		return scannedFiles === 0
			? "No file of the rules' languages was read: check `language` in the rules, `paths` and `globs`."
			: "No rule matched. Call `inspect` with a few lines of the real code and the rules to see how the code is read.";
	}
	const { pattern, language } = by;
	if (scannedFiles === 0) {
		return `No \`${language}\` file was read: check \`language\`, \`paths\` and \`globs\` (hidden and git-ignored files are skipped).`;
	}
	const text = pattern.trim();
	const inspecting = "Call `inspect` with a few lines of the real code and this pattern to see how both are read.";
	if (/^py(thon)?$/i.test(language) && /^(class|def|if|for|while|with|try)\b.*:$/.test(text)) {
		return `Leave out the final colon: a Python pattern has none without its body. ${inspecting}`;
	}
	const start = /^(?:(?:export|pub|async)\s+)*(function|func|fn)\b.*\{/s.exec(text)?.[1];
	if (start !== undefined) {
		return `A written-out function matches only functions with the same parts, such as a return type; \`${start} $F\` alone matches any. ${inspecting}`;
	}
	return inspecting;
}

/** A pattern and the language it is read in. */
type ByPattern = { readonly pattern: string; readonly language: string };

/**
 * Finds what a command matches, by a pattern or (without one) by rules. A pattern written as a regular expression that
 * finds nothing, or that ast-grep can't read, is refused as one: an empty answer would read as "there is no such code".
 */
async function findCode(by: ByPattern | undefined, ...search: Parameters<typeof find>): Promise<Found> {
	const regular = by !== undefined && isRegularExpression(by);
	try {
		const found = await find(...search);
		if (!regular || found.total > 0) return found;
	} catch (error) {
		if (!regular || !(error instanceof Error && error.message.includes("Cannot parse query"))) throw error;
	}
	throw regularExpression("nothing matches, and `pattern`");
}

/** The refusal of a pattern written as a regular expression. A small model drops its backslashes only when told to. */
function regularExpression(subject: string) {
	return invalid(
		"args",
		`astgrep: ${subject} looks like a regular expression. A pattern is plain code without backslashes, where ` +
			"`$NAME` stands for any one node and `$$$NAME` for any number: write `console.log($$$ARGS)`, not " +
			"`console\\.log\\(.*\\)`. If it is meant as code, call `inspect` to see how it is read",
	);
}

/**
 * Whether a pattern reads like a regular expression: by what stands outside its strings and regular expression literals,
 * and only by marks that are rarely code (`import a.*` is).
 */
function isRegularExpression({ pattern, language }: ByPattern): boolean {
	const code = withoutTexts(pattern).replace(/\/(?:\\.|[^/\\\n])+\//g, "");
	const marks = [/\.[*+]\??\)/, /\\[wsdbWSDB](?!\w)/, /\(\?[:=!]/, /\[\^[^\]]*\][*+]/];
	// A backslash starts a lambda in Haskell and a key path in Swift.
	if (!/^(haskell|hs|swift)$/i.test(language)) marks.push(/\\[.()[\]]/);
	return marks.some((mark) => mark.test(code));
}

/** Code without its quoted texts. */
function withoutTexts(code: string): string {
	return code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, "");
}

/** Refuses new code that would be wrong. When the pattern is a regular expression, that is what to put right first. */
function refuseLostCode(by: ByPattern, rewrite: string): void {
	try {
		refuseNumberedGroups(by.pattern, rewrite, by.language);
		refuseUnknownNames(by.pattern, rewrite);
	} catch (error) {
		throw isRegularExpression(by) ? regularExpression("`pattern`") : error;
	}
}

/**
 * Refuses a rewrite with a regular expression's numbered group (`$1`, `\1`), which would be written into the code as it
 * is. A `$1` in a shell or a Swift closure, one in a string and one the pattern has too are code.
 */
function refuseNumberedGroups(pattern: string, rewrite: string, language: string): void {
	if (/^(bash|sh|swift)$/i.test(language)) return;
	const group = /(?:\$|\\)\d/.exec(withoutTexts(rewrite))?.[0];
	if (group === undefined || pattern.includes(group)) return;
	throw invalid(
		"args",
		`astgrep: \`rewrite\` uses ${group}, a regular expression's group; patterns capture by name: ` +
			"`console.log($$$ARGS)` becomes `logger.debug($$$ARGS)`",
	);
}

/**
 * Refuses a rewrite with a `$NAME` its pattern doesn't capture: ast-grep would write nothing in its place, silently
 * losing code. `$NAME` and `$$$NAME` are different captures; a name starting with `_` captures nothing.
 */
function refuseUnknownNames(pattern: string, rewrite: string): void {
	const known = new Set(namesIn(pattern).filter((name) => !/^\$+_/.test(name)));
	const unknown = [...new Set(namesIn(rewrite))].filter((name) => !known.has(name));
	if (unknown.length > 0) {
		throw invalid(
			"args",
			`astgrep: \`rewrite\` uses ${unknown.join(", ")}, which \`pattern\` doesn't capture, so that code would be lost; ` +
				`it captures ${known.size === 0 ? "nothing" : [...known].join(", ")}`,
		);
	}
}

/** The metavariables in a text, as `$NAME` (one node, also written `$$NAME`) or `$$$NAME` (any number). */
function namesIn(text: string): string[] {
	return [...text.matchAll(/(\${1,3})([A-Z_][A-Z0-9_]*)/g)].map(
		([, sign, name]) => `${sign === "$$$" ? "$$$" : "$"}${name}`,
	);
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
		refuseLostCode({ pattern, language }, rewrite);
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

function totalsOf({ files, fileCount, scannedFiles, truncated, warnings }: Found) {
	return {
		files: files.map(({ file, count }) => ({ file, count })),
		fileCount,
		...(scannedFiles === undefined ? {} : { scannedFiles }),
		truncated,
		warnings: [...warnings],
	};
}
