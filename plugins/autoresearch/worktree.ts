// The git side of an experiment: its own branch in its own worktree, so the folder people and agents work in is never
// touched. Every destructive command first checks that it runs in that worktree and on that branch.

import { posix } from "node:path";
import { BACKGROUND_CONTEXT, type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";

const GIT_TIMEOUT_SECONDS = 120;
const OUTPUT_MAX = 256 * 1024;

/** Where experiments' worktrees live in a repository; kept out of its status by `info/exclude`. */
export const WORKTREES = ".autoresearch";

export type Worktree = { readonly folder: string; readonly branch: string };

export function refused(text: string) {
	return invalid("args", `autoresearch: ${text}`);
}

/** Runs `git <args>` in `cwd`, without the repository's hooks; answers its stdout, or refuses in git's words. */
export async function git(
	env: ExecutionEnv,
	cwd: string,
	args: readonly string[],
	context: Context,
	variables: Record<string, string> = {},
): Promise<string> {
	let stdout = "";
	let stderr = "";
	const result = await env.exec(
		["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", "-c", "core.quotePath=off", ...args],
		{
			cwd,
			timeout: GIT_TIMEOUT_SECONDS,
			env: { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", ...variables },
			onOutput: (text, _context, info) => {
				if (info.stream === "stdout") stdout = (stdout + text).slice(0, OUTPUT_MAX);
				else stderr = (stderr + text).slice(0, OUTPUT_MAX);
			},
		},
		context,
	);
	context.abortSignal?.throwIfAborted();
	if (!result.ok) throw refused(`git ${args[0]}: ${result.error.message}`);
	if (result.value.exitCode !== 0) throw refused(`git ${args[0]}: ${stderr.trim().split("\n")[0] ?? "failed"}`);
	return stdout.trimEnd();
}

/** Who commits: the repository's own identity, or the plugin where it has none. */
async function identity(env: ExecutionEnv, cwd: string, context: Context): Promise<Record<string, string>> {
	try {
		await git(env, cwd, ["var", "GIT_COMMITTER_IDENT"], context);
		return {};
	} catch {
		context.abortSignal?.throwIfAborted();
		const [name, email] = ["Pi Autoresearch", "autoresearch@localhost"];
		return {
			GIT_AUTHOR_NAME: name,
			GIT_AUTHOR_EMAIL: email,
			GIT_COMMITTER_NAME: name,
			GIT_COMMITTER_EMAIL: email,
		};
	}
}

/** Runs `work` with an index file of its own at `index`, so nothing it adds stays staged. */
async function withIndex<T>(
	env: ExecutionEnv,
	index: string,
	work: (variables: Record<string, string>) => Promise<T>,
): Promise<T> {
	try {
		return await work({ GIT_INDEX_FILE: index });
	} finally {
		await env.remove(index, { force: true }, BACKGROUND_CONTEXT);
	}
}

/** A commit of `tree` on `parent`, on no branch yet. */
async function commitTree(
	env: ExecutionEnv,
	cwd: string,
	{ tree, parent, message }: { readonly tree: string; readonly parent: string; readonly message: string },
	context: Context,
): Promise<string> {
	const who = await identity(env, cwd, context);
	return git(env, cwd, ["commit-tree", tree, "-p", parent, "-m", message], context, who);
}

export type Repository = {
	readonly top: string;
	/** The common git folder, shared by every worktree. */
	readonly gitDir: string;
	/** Where the session works below `top`; empty at its top. */
	readonly subfolder: string;
	readonly head: string;
};

/** The repository `cwd` is in; refused outside one, or before its first commit. */
export async function repositoryAt(env: ExecutionEnv, cwd: string, context: Context): Promise<Repository> {
	let top: string;
	try {
		top = await git(env, cwd, ["rev-parse", "--show-toplevel"], context);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		throw refused(`${cwd} is in no git repository, which experiments need to revert changes (${words(error)})`);
	}
	const gitDir = await git(env, cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"], context);
	const subfolder = (await git(env, cwd, ["rev-parse", "--show-prefix"], context)).replace(/\/$/, "");
	try {
		const head = await git(env, cwd, ["rev-parse", "--verify", "HEAD^{commit}"], context);
		return { top, gitDir, subfolder, head };
	} catch {
		context.abortSignal?.throwIfAborted();
		throw refused("this repository has no commit yet; commit once, then start");
	}
}

export function words(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Makes the experiment's branch and worktree from `repository`'s HEAD. `include` names files or folders of the session's
 * folder to take as they are there now, uncommitted (a benchmark script just written): they become the branch's first
 * commit, through an index of its own, so the session's index and files stay as they are. An ignored file is taken only
 * where `include` names it itself, never as part of a folder.
 */
export async function addWorktree(
	env: ExecutionEnv,
	repository: Repository,
	{ cwd, slug, include }: { readonly cwd: string; readonly slug: string; readonly include: readonly string[] },
	context: Context,
): Promise<Worktree & { readonly base: string; readonly included: readonly string[] }> {
	let base = repository.head;
	if (include.length > 0) {
		const folders: string[] = [];
		const files: string[] = [];
		for (const path of include) {
			const info = await env.fileInfo(`${cwd}/${path}`, context);
			(info.ok && info.value.kind === "directory" ? folders : files).push(path);
		}
		await withIndex(env, `${repository.gitDir}/autoresearch-${slug}.index`, async (own) => {
			const add = ["--literal-pathspecs", "add"];
			await git(env, cwd, ["read-tree", base], context, own);
			if (folders.length > 0) await git(env, cwd, [...add, "--", ...folders], context, own);
			if (files.length > 0) await git(env, cwd, [...add, "--force", "--", ...files], context, own);
			const tree = await git(env, cwd, ["write-tree"], context, own);
			if (tree !== (await treeOf(env, cwd, base, context))) {
				const message = "autoresearch: files the experiment starts with";
				base = await commitTree(env, cwd, { tree, parent: base, message }, context);
			}
		});
	}
	const included = base === repository.head ? [] : await changedFiles(env, cwd, repository.head, base, {}, context);
	await exclude(env, repository.gitDir, context);
	const folder = `${repository.top}/${WORKTREES}/${slug}`;
	const branch = `autoresearch/${slug}`;
	await git(env, repository.top, ["worktree", "add", "-b", branch, folder, base], context);
	return { folder, branch, base, included };
}

/** Keeps the worktrees' folder out of the repository's status, without touching a tracked file. */
async function exclude(env: ExecutionEnv, gitDir: string, context: Context): Promise<void> {
	const line = `/${WORKTREES}/`;
	const path = `${gitDir}/info/exclude`;
	const read = await env.readTextFile(path, context);
	const text = read.ok ? read.value : "";
	if (text.split("\n").includes(line)) return;
	const made = await env.createDir(`${gitDir}/info`, { recursive: true }, context);
	if (!made.ok) throw refused(made.error.message);
	const wrote = await env.appendFile(path, `${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`, context);
	if (!wrote.ok) throw refused(wrote.error.message);
}

/** Brings a removed worktree back on its branch. */
export async function restoreWorktree(
	env: ExecutionEnv,
	top: string,
	{ folder, branch }: Worktree,
	context: Context,
): Promise<void> {
	await git(env, top, ["worktree", "prune"], context);
	await git(env, top, ["worktree", "add", folder, branch], context);
}

/** Refuses unless `folder` is a linked worktree's own top: never the repository's main folder. */
async function checkWorktree(env: ExecutionEnv, { folder }: Worktree, context: Context): Promise<void> {
	const paths = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"];
	const [top, own, common] = (await git(env, folder, paths, context)).split("\n");
	const real = await env.canonicalPath(folder, context);
	if (!real.ok || top !== real.value || own === common) {
		throw refused(`${folder} is not the experiment's worktree any more`);
	}
}

/** Refuses unless the worktree is there and on its branch. */
export async function checkOnBranch(env: ExecutionEnv, worktree: Worktree, context: Context): Promise<void> {
	await checkWorktree(env, worktree, context);
	const on = await git(env, worktree.folder, ["rev-parse", "--abbrev-ref", "HEAD"], context);
	if (on !== worktree.branch) {
		throw refused(`${worktree.folder} is on ${on}, not on ${worktree.branch}; check that branch out again`);
	}
}

function treeOf(env: ExecutionEnv, cwd: string, commit: string, context: Context): Promise<string> {
	return git(env, cwd, ["rev-parse", `${commit}^{tree}`], context);
}

/**
 * The trial's change as a tree, everything in the worktree that isn't ignored; undefined when it is `best`'s own. Taken
 * before the benchmark, so what that writes is never part of it, and through an index of its own, so a refused trial
 * leaves nothing staged.
 */
export async function changeIn(
	env: ExecutionEnv,
	folder: string,
	best: string,
	context: Context,
): Promise<string | undefined> {
	const own = await git(env, folder, ["rev-parse", "--absolute-git-dir"], context);
	const tree = await withIndex(env, `${own}/autoresearch.index`, async (index) => {
		// From what is committed: a tracked file that is ignored too would be left out otherwise.
		await git(env, folder, ["read-tree", "HEAD"], context, index);
		await git(env, folder, ["add", "--all"], context, index);
		return git(env, folder, ["write-tree"], context, index);
	});
	return tree === (await treeOf(env, folder, best, context)) ? undefined : tree;
}

/** Puts the worktree's files at `tree` (a tree or commit), with the branch left where it is and nothing staged. */
export async function putFiles(env: ExecutionEnv, worktree: Worktree, tree: string, context: Context): Promise<void> {
	await checkWorktree(env, worktree, context);
	await git(env, worktree.folder, ["read-tree", "--reset", "-u", tree], context);
	await git(env, worktree.folder, ["clean", "-fd", "--quiet"], context);
	await git(env, worktree.folder, ["reset", "--quiet"], context);
}

/**
 * The files that differ between `from` and `to`, relative to `cwd`: below `paths` (relative to it too) where given, and
 * with `added` only those that `from` doesn't have.
 */
export async function changedFiles(
	env: ExecutionEnv,
	cwd: string,
	from: string,
	to: string,
	{ paths, added }: { readonly paths?: readonly string[]; readonly added?: boolean },
	context: Context,
): Promise<string[]> {
	const below = paths === undefined ? [] : ["--", ...paths];
	const only = added === true ? ["--diff-filter=A"] : [];
	const args = ["--literal-pathspecs", "diff-tree", "-r", "--no-renames", "--name-only", ...only, from, to, ...below];
	const listed = (await git(env, cwd, args, context)).split("\n").filter(Boolean);
	const prefix = await git(env, cwd, ["rev-parse", "--show-prefix"], context);
	return listed.map((file) => posix.relative(prefix, file));
}

/** The tracked files below `cwd` that `commands` name word for word, such as the script a benchmark runs. */
export async function filesNamedIn(
	env: ExecutionEnv,
	cwd: string,
	commands: readonly string[],
	context: Context,
): Promise<string[]> {
	const named = new Set(
		commands
			.flatMap((command) => command.match(/[^\s'"`;&|<>()=]+/g) ?? [])
			.map((word) => word.replace(/^(?:\.\/)+/, ""))
			.filter((word) => !/^[-/~$]|^$|(?:^|\/)\.\.(?:\/|$)/.test(word)),
	);
	if (named.size === 0) return [];
	const listed = await git(env, cwd, ["--literal-pathspecs", "ls-files", "--", ...named], context);
	// A named folder lists everything in it: only files count.
	return listed.split("\n").filter((path) => named.has(path));
}

/** Commits a kept trial's `tree` on `best`, whatever the agent committed in between. */
export function commitChange(
	env: ExecutionEnv,
	folder: string,
	change: { readonly tree: string; readonly parent: string; readonly message: string },
	context: Context,
): Promise<string> {
	return commitTree(env, folder, change, context);
}

/** Puts the worktree and its branch at `commit`: every other change and untracked file goes, ignored ones stay. */
export async function resetTo(env: ExecutionEnv, worktree: Worktree, commit: string, context: Context): Promise<void> {
	await checkWorktree(env, worktree, context);
	await git(env, worktree.folder, ["checkout", "--force", "-B", worktree.branch, commit], context);
	await git(env, worktree.folder, ["clean", "-fd", "--quiet"], context);
}

/** Removes the worktree, with what is uncommitted in it; its branch stays. */
export async function removeWorktree(
	env: ExecutionEnv,
	top: string,
	worktree: Worktree,
	context: Context,
): Promise<void> {
	await checkWorktree(env, worktree, context);
	await git(env, top, ["worktree", "remove", "--force", worktree.folder], context);
	// The folder they are all in goes with the last one; it refuses while it holds another.
	await env.exec(["rmdir", `${top}/${WORKTREES}`], { cwd: top, timeout: GIT_TIMEOUT_SECONDS }, context);
}

/** Undoes `addWorktree` after a start that failed. */
export async function discardWorktree(
	env: ExecutionEnv,
	top: string,
	worktree: Worktree,
	context: Context,
): Promise<void> {
	await removeWorktree(env, top, worktree, context);
	await git(env, top, ["branch", "--quiet", "-D", worktree.branch], context);
}
