import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  fetchPushedBranch,
  latestChangelogTitle,
  prepareStoreClone,
  stageStoreSubmission,
  storeUpstream,
} from "./store-submission.ts";

const root = path.resolve(__dirname, "..");
const { values } = parseArgs({
  options: {
    branch: { type: "string" },
    title: { type: "string" },
    fork: { type: "string", default: process.env.RAYCAST_EXTENSIONS_FORK ?? "chenghsj/raycast-extensions" },
    "update-images": { type: "boolean", default: false },
    push: { type: "boolean", default: false },
  },
});

const store = path.join(root, "dist", "store");
const clone = path.join(root, "dist", "raycast-extensions");
const extension = JSON.parse(readFileSync(path.join(store, "package.json"), "utf8")).name as string;
const changelogTitle = latestChangelogTitle(store);
const title = values.title ?? `[App Hopper] ${changelogTitle}`;
const branch =
  values.branch ??
  `app-hopper-${changelogTitle
    .toLowerCase()
    .replace(/[^a-z\d]+/g, "-")
    .replace(/^-|-$/g, "")}`;

const forkURL = `https://github.com/${values.fork}`;
const owner = values.fork.split("/")[0];
console.log("Preparing the Raycast extensions checkout. The first run downloads its history and takes a few minutes.");
prepareStoreClone(clone, extension);
// A branch already pushed for review may hold reviewers' commits, so build on it instead of replacing it.
const base = fetchPushedBranch(clone, forkURL, branch);
if (base) console.log(`Adding to ${branch} as pushed to ${forkURL}.`);
const { changed, keptImages } = stageStoreSubmission({
  clone,
  store,
  extension,
  branch,
  message: title,
  base,
  updateImages: values["update-images"],
});
console.log(`Committed ${changed.length} file(s) on ${branch} in ${clone}:`);
for (const file of changed) console.log(`  ${file}`);
if (keptImages.length) {
  console.log("Kept the Store's copy of these images. Pass --update-images if their content changed:");
  for (const file of keptImages) console.log(`  ${file}`);
}

if (!values.push) {
  console.log(`\nNothing was pushed. Review the commit, then run again with --push to push ${branch} to ${forkURL}`);
  console.log(`and open a draft pull request against ${storeUpstream}.`);
} else {
  execFileSync("git", ["push", forkURL, `${branch}:${branch}`], { cwd: clone, stdio: "inherit" });
  const open = execFileSync(
    "gh",
    ["pr", "list", "--repo", "raycast/extensions", "--head", `${owner}:${branch}`, "--json", "url", "--jq", ".[0].url"],
    { encoding: "utf8" },
  ).trim();
  if (open) {
    console.log(`\nUpdated the open pull request: ${open}`);
  } else {
    const directory = mkdtempSync(path.join(os.tmpdir(), "app-hopper-store-pr-"));
    try {
      const body = path.join(directory, "body.md");
      writeFileSync(
        body,
        execFileSync("git", ["show", "origin/main:.github/pull_request_template.md"], { cwd: clone, encoding: "utf8" }),
      );
      execFileSync(
        "gh",
        [
          "pr",
          "create",
          "--draft",
          "--repo",
          "raycast/extensions",
          "--base",
          "main",
          "--head",
          `${owner}:${branch}`,
        ].concat(["--title", title, "--body-file", body]),
        { stdio: "inherit" },
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
    console.log("\nFill in the description and checklist, then mark the pull request ready for review.");
  }
}
