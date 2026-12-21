import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

export const storeUpstream = "https://github.com/raycast/extensions";
const imageFile = /\.(?:png|jpe?g|gif|webp)$/i;

export type StoreSubmission = {
  /** Checkout of the Raycast extensions repository; created on first use. */
  clone: string;
  /** Exported Store sources, usually `dist/store`. */
  store: string;
  /** Folder name under `extensions/`. */
  extension: string;
  branch: string;
  message: string;
  /** Replace images the Store already has. Raycast optimizes them after a merge. */
  updateImages?: boolean;
  upstream?: string;
  /** Commit to build on. Defaults to the latest upstream `main`; pass the pushed branch to add to an open review. */
  base?: string;
};

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).toString();
}

/**
 * The Ray CLI publishes from the extension's own repository and runs Git in the working directory.
 * `dist/store` is an ignored folder of this repository, so the CLI would check out this repository instead.
 * The submission therefore uses a separate checkout, limited to this extension's folder.
 */
function prepareClone(clone: string, extension: string, upstream: string): void {
  if (!existsSync(path.join(clone, ".git"))) {
    execFileSync(
      "git",
      [
        "clone",
        "--quiet",
        "--filter=blob:none",
        "--no-checkout",
        "--single-branch",
        "--branch",
        "main",
        upstream,
        clone,
      ],
      { stdio: ["ignore", "inherit", "inherit"] },
    );
    git(clone, ["sparse-checkout", "set", "--no-cone", `/extensions/${extension}/`]);
  } else if (git(clone, ["remote", "get-url", "origin"]).trim() !== upstream) {
    throw new Error(`${clone} is not a checkout of ${upstream}. Remove it and run the submission again.`);
  }
  git(clone, ["fetch", "--quiet", "origin", "main"]);
}

/** Fetches a branch already pushed for review, so later commits keep what reviewers added to it. */
export function fetchPushedBranch(clone: string, remote: string, branch: string): string | undefined {
  try {
    git(clone, ["fetch", "--quiet", remote, branch]);
  } catch {
    return undefined;
  }
  return git(clone, ["rev-parse", "FETCH_HEAD"]).trim();
}

/**
 * URL of the open pull request from `owner`'s `branch`, if there is one.
 * `gh pr list --head` takes a branch name only and finds nothing for `owner:branch`. This filter takes both.
 */
export function findOpenPullRequest(
  owner: string,
  branch: string,
  gh: (args: string[]) => string = (args) => execFileSync("gh", args, { encoding: "utf8" }),
): string | undefined {
  const urls = gh([
    "api",
    "--method",
    "GET",
    "repos/raycast/extensions/pulls",
    "-f",
    `head=${owner}:${branch}`,
    "-f",
    "state=open",
    "--jq",
    ".[].html_url",
  ]);
  return urls.split("\n").find(Boolean);
}

export function prepareStoreClone(clone: string, extension: string, upstream = storeUpstream): void {
  if (!/^[\w.-]+$/.test(extension)) throw new Error(`Invalid extension folder: ${extension}`);
  prepareClone(clone, extension, upstream);
}

/** Points `branch` at the base and adds one commit that replaces the extension's folder with the export. */
export function stageStoreSubmission(options: StoreSubmission): { changed: string[]; keptImages: string[] } {
  const { clone, store, extension, branch, message } = options;
  if (!/^[\w./-]+$/.test(branch) || branch === "main") throw new Error(`Invalid submission branch: ${branch}`);
  if (!existsSync(path.join(store, "package.json"))) throw new Error(`No Store export at ${store}.`);

  prepareStoreClone(clone, extension, options.upstream);
  const folder = `extensions/${extension}`;
  git(clone, ["checkout", "--quiet", "--force", "-B", branch, options.base ?? "origin/main"]);
  rmSync(path.join(clone, folder), { recursive: true, force: true });
  cpSync(store, path.join(clone, folder), { recursive: true });
  git(clone, ["add", "--all", "--", folder]);

  const staged = () => git(clone, ["diff", "--cached", "--name-only", "-z"]).split("\0").filter(Boolean);
  const keptImages = options.updateImages
    ? []
    : git(clone, ["diff", "--cached", "--name-only", "--diff-filter=M", "-z"])
        .split("\0")
        .filter((file) => imageFile.test(file));
  if (keptImages.length) git(clone, ["restore", "--source=HEAD", "--staged", "--worktree", "--", ...keptImages]);

  const changed = staged();
  const outside = changed.filter((file) => !file.startsWith(`${folder}/`));
  if (outside.length) throw new Error(`Submission would change files outside ${folder}:\n${outside.join("\n")}`);
  if (!changed.length) throw new Error("Nothing to submit: the Store already has this export.");
  git(clone, ["commit", "--quiet", "--message", message]);
  return { changed, keptImages };
}

/** Title of the newest changelog entry, used to name the submission. */
export function latestChangelogTitle(store: string): string {
  const title = /^## \[([^\]\n]+)\]/m.exec(readFileSync(path.join(store, "CHANGELOG.md"), "utf8"))?.[1];
  if (!title) throw new Error("CHANGELOG.md has no entry to name the submission after.");
  return title;
}
