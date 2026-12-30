import {
  downloadSearchCompanion,
  readSearchArchive,
  validateSearchRelease,
  searchReleaseLocation,
} from "./search-companion-archive";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isNewerCompanion } from "../src/browsers/companion-release";
import { bundledSearchCompanion, searchCompanionFiles, type SearchCompanion } from "../src/browsers/search-companion";

const directory = "dist/search-companion";
const config = "search-companion-integration.json";
const pin = path.join("assets", config);

async function archive(companion: SearchCompanion) {
  const stage = await mkdtemp(path.join(tmpdir(), "search-zip-"));
  try {
    // Keep checkout timestamps, file modes and macOS extra fields out of the release digest.
    for (const name of searchCompanionFiles) {
      const file = path.join(stage, name);
      await writeFile(file, companion.files[name], { mode: 0o644 });
      await utimes(file, 946684800, 946684800);
    }
    return execFileSync("/usr/bin/zip", ["-X", "-q", "-", ...searchCompanionFiles], {
      cwd: stage,
      env: { TZ: "UTC", COPYFILE_DISABLE: "1" },
    });
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function main() {
  const command = process.argv[2];
  const bundled = await bundledSearchCompanion("assets");
  const version = bundled.version;
  const { name, tag, zipUrl } = searchReleaseLocation(version);
  const file = path.join(directory, name);
  const metadata = path.join(directory, config);
  const pinned = JSON.parse(await readFile(pin, "utf8")).companion;
  if (command !== "package" && pinned !== null && !isNewerCompanion(version, validateSearchRelease(pinned).version)) {
    throw new Error("Increase assets/search-companion/manifest.json version before publishing");
  }

  if (command === "verify-download") {
    const release = validateSearchRelease(JSON.parse(await readFile(metadata, "utf8")).companion);
    if (release.version !== version) throw new Error("Rebuild the Search companion ZIP before verifying");
    const downloaded = await downloadSearchCompanion(release);
    if (!isDeepStrictEqual(downloaded, bundled)) throw new Error("Public Search companion differs from source");
    const temp = pin + ".tmp";
    await writeFile(temp, JSON.stringify({ companion: release }, null, 2) + "\n");
    await rename(temp, pin);
    console.log("Verified public Search companion and updated " + pin);
    return;
  }

  if (command !== "package" && command !== "prepare") throw new Error("Expected package, prepare or verify-download");
  const bytes = await archive(bundled);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const release = { version, zipUrl, sha256 };
  await mkdir(directory, { recursive: true });
  await writeFile(file, bytes);
  const actual = await readSearchArchive(file, release);
  if (!isDeepStrictEqual(actual, bundled)) throw new Error("Search companion ZIP differs from source");
  await writeFile(metadata, JSON.stringify({ companion: release }, null, 2) + "\n");
  await writeFile(path.join(directory, "SHA256SUMS"), `${sha256}  ${name}\n`);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `tag=${tag}\nversion=${version}\nfile=${file}\n`);
  }
  console.log("Verified " + file);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
