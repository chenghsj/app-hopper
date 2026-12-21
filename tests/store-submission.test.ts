import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  fetchPushedBranch,
  findOpenPullRequest,
  latestChangelogTitle,
  stageStoreSubmission,
} from "../scripts/store-submission.ts";

const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];

function fixture(t: test.TestContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), "app-hopper-store-submission-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", [...identity, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString();
  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };

  // The Raycast extensions repository, with this extension and someone else's.
  const upstream = path.join(root, "upstream");
  write("upstream/extensions/hopper/package.json", '{"name":"hopper"}');
  write("upstream/extensions/hopper/src/old.ts", "old");
  write("upstream/extensions/hopper/src/removed.ts", "removed");
  write("upstream/extensions/hopper/metadata/shot.png", "optimized");
  write("upstream/extensions/other/package.json", '{"name":"other"}');
  git(root, "init", "-q", "-b", "main", upstream);
  git(upstream, "add", ".");
  git(upstream, "commit", "-q", "-m", "Upstream");

  // The source repository; its export lives in an ignored folder, as dist/store does.
  const source = path.join(root, "source");
  write("source/.gitignore", "dist/\n");
  write("source/tracked.txt", "source");
  git(root, "init", "-q", "-b", "main", source);
  git(source, "add", ".");
  git(source, "commit", "-q", "-m", "Source");
  write("source/dist/store/package.json", '{"name":"hopper"}');
  write(
    "source/dist/store/CHANGELOG.md",
    "# Changes\n\n## [Faster switching] - {PR_MERGE_DATE}\n\n## [Older] - 2026-01-01\n",
  );
  write("source/dist/store/src/old.ts", "new");
  write("source/dist/store/src/added.ts", "added");
  write("source/dist/store/metadata/shot.png", "original");
  write("source/dist/store/metadata/new-shot.png", "new image");

  const clone = path.join(source, "dist", "raycast-extensions");
  const options = {
    clone,
    store: path.join(source, "dist", "store"),
    extension: "hopper",
    branch: "hopper-update",
    message: "Update Hopper",
    upstream,
  };
  // Commits in the submission checkout need an identity on machines without a global one.
  const stage = (overrides = {}) => {
    if (existsSync(path.join(clone, ".git"))) return stageStoreSubmission({ ...options, ...overrides });
    process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "Test";
    process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "test@example.com";
    return stageStoreSubmission({ ...options, ...overrides });
  };
  return { root, upstream, source, clone, git, write, stage };
}

test("a submission replaces only the extension's folder and leaves the source repository untouched", (t) => {
  const { source, clone, git, stage } = fixture(t);
  const sourceHead = git(source, "rev-parse", "HEAD");
  const { changed, keptImages } = stage();

  assert.deepEqual(changed.sort(), [
    "extensions/hopper/CHANGELOG.md",
    "extensions/hopper/metadata/new-shot.png",
    "extensions/hopper/src/added.ts",
    "extensions/hopper/src/old.ts",
    "extensions/hopper/src/removed.ts",
  ]);
  assert.deepEqual(keptImages, ["extensions/hopper/metadata/shot.png"]);
  assert.equal(git(clone, "show", "HEAD:extensions/hopper/metadata/shot.png"), "optimized");
  assert.equal(git(clone, "show", "HEAD:extensions/hopper/src/old.ts"), "new");
  assert.equal(git(clone, "show", "HEAD:extensions/other/package.json"), '{"name":"other"}');
  assert.equal(git(clone, "log", "--format=%s", "origin/main..HEAD").trim(), "Update Hopper");
  assert.equal(git(clone, "branch", "--show-current").trim(), "hopper-update");
  assert.equal(git(clone, "status", "--porcelain"), "");
  assert.equal(existsSync(path.join(clone, "extensions/other")), false, "Other extensions stay out of the checkout");

  assert.equal(git(source, "rev-parse", "HEAD"), sourceHead);
  assert.equal(git(source, "branch", "--show-current").trim(), "main");
  assert.equal(git(source, "status", "--porcelain"), "");
});

test("changed images are sent only on request, and an unchanged export has nothing to submit", (t) => {
  const { upstream, clone, git, stage } = fixture(t);
  const { changed, keptImages } = stage({ updateImages: true });
  assert(changed.includes("extensions/hopper/metadata/shot.png"));
  assert.deepEqual(keptImages, []);
  assert.equal(git(clone, "show", "HEAD:extensions/hopper/metadata/shot.png"), "original");

  // Once upstream merges the submission, the same export is no longer a change.
  git(upstream, "pull", "-q", clone, "hopper-update");
  assert.throws(() => stage({ updateImages: true }), /Nothing to submit/);
});

test("a branch already pushed for review is built on, keeping reviewers' commits", (t) => {
  const { root, clone, git, write, stage } = fixture(t);
  stage();
  const fork = path.join(root, "fork");
  git(root, "clone", "-q", "--bare", clone, fork);
  assert.equal(fetchPushedBranch(clone, fork, "missing-branch"), undefined);

  // A reviewer adds a commit to the pushed branch.
  const review = path.join(root, "review");
  git(root, "clone", "-q", "--branch", "hopper-update", fork, review);
  writeFileSync(path.join(review, "extensions/hopper/src/added.ts"), "reviewed");
  git(review, "commit", "-q", "-am", "Review suggestion");
  git(review, "push", "-q", "origin", "hopper-update");

  write("source/dist/store/src/later.ts", "later");
  const base = fetchPushedBranch(clone, fork, "hopper-update");
  assert(base);
  // The export still has the pre-review file, so the follow-up reverts it visibly instead of dropping the commit.
  const { changed } = stage({ base, message: "Follow up" });
  assert.deepEqual(changed.sort(), ["extensions/hopper/src/added.ts", "extensions/hopper/src/later.ts"]);
  assert.deepEqual(git(clone, "log", "--format=%s", "origin/main..HEAD").trim().split("\n"), [
    "Follow up",
    "Review suggestion",
    "Update Hopper",
  ]);
});

test("the open pull request is looked up by the fork's owner and branch, and none is reported when the branch has none", () => {
  const queries: string[][] = [];
  const answering = (reply: string) => (args: string[]) => {
    queries.push(args);
    return reply;
  };
  const url = "https://github.com/raycast/extensions/pull/7";

  assert.equal(findOpenPullRequest("someone", "hopper-update", answering(`${url}\n`)), url);
  assert.equal(findOpenPullRequest("someone", "hopper-update", answering("")), undefined, "A new one must be opened");
  assert.equal(findOpenPullRequest("someone", "hopper-update", answering("\n")), undefined);

  // `gh pr list --head owner:branch` finds nothing, which made a second push try to open the pull request again.
  const [query] = queries;
  assert.deepEqual(query.slice(0, 4), ["api", "--method", "GET", "repos/raycast/extensions/pulls"]);
  assert.ok(query.includes("head=someone:hopper-update"), "A branch name alone can match another fork's pull request");
  assert.ok(query.includes("state=open"));
});

test("unsafe targets are refused before the checkout is touched", (t) => {
  const { clone, stage } = fixture(t);
  assert.throws(() => stage({ branch: "main" }), /Invalid submission branch/);
  assert.throws(() => stage({ branch: "bad branch" }), /Invalid submission branch/);
  assert.throws(() => stage({ extension: "../other" }), /Invalid extension folder/);
  assert.throws(() => stage({ store: path.join(clone, "missing") }), /No Store export/);
  assert.equal(existsSync(clone), false);
});

test("the submission is named after the newest changelog entry", (t) => {
  const { source } = fixture(t);
  const store = path.join(source, "dist", "store");
  assert.equal(latestChangelogTitle(store), "Faster switching");
  writeFileSync(path.join(store, "CHANGELOG.md"), "# Changes\n");
  assert.throws(() => latestChangelogTitle(store), /no entry/);
  assert.equal(readFileSync(path.join(store, "package.json"), "utf8"), '{"name":"hopper"}');
});
