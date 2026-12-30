import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { execBinary } from "../src/helpers/applescript";
import { downloadCompanionArchive } from "../src/browsers/companion-download";
import { isCompanionVersion } from "../src/browsers/companion-release";

import { companion, searchCompanionFiles, maxBytes } from "../src/browsers/search-companion";
export interface SearchCompanionRelease {
  version: string;
  zipUrl: string;
  sha256: string;
}

export function searchReleaseLocation(version: string) {
  if (!isCompanionVersion(version)) throw new Error("Invalid Search companion version");
  const tag = `search-companion-v${version}`;
  const name = `app-hopper-search-companion-${version}.zip`;
  return { tag, name, zipUrl: `https://github.com/chenghsj/app-hopper/releases/download/${tag}/${name}` };
}
export function validateSearchRelease(value: unknown): SearchCompanionRelease {
  const release = value as Partial<SearchCompanionRelease> | null;
  if (
    !isCompanionVersion(release?.version) ||
    release.zipUrl !== searchReleaseLocation(release.version).zipUrl ||
    typeof release.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(release.sha256)
  ) {
    throw new Error("Invalid Search companion release");
  }
  return { version: release.version, zipUrl: release.zipUrl, sha256: release.sha256 };
}

export async function readSearchArchive(file: string, release: SearchCompanionRelease) {
  const bytes = await readFile(file);
  if (bytes.length > maxBytes || createHash("sha256").update(bytes).digest("hex") !== release.sha256) {
    throw new Error("Search companion checksum or size did not match the release");
  }
  const unzip = async (...args: string[]) => (await execBinary("/usr/bin/unzip", args)).stdout;
  const names = (await unzip("-Z1", file)).trimEnd().split("\n");
  if (names.length !== searchCompanionFiles.length || !searchCompanionFiles.every((name) => names.includes(name))) {
    throw new Error("Unexpected files in Search companion ZIP");
  }
  // Only read these two entries to stdout. An archive never controls a destination path.
  const result = companion(await unzip("-p", file, "manifest.json"), await unzip("-p", file, "background.js"));
  if (result.version !== release.version) throw new Error("Search companion version did not match the release");
  return result;
}

export async function downloadSearchCompanion(release: SearchCompanionRelease, fetcher: typeof fetch = fetch) {
  validateSearchRelease(release);
  const directory = await mkdtemp(path.join(tmpdir(), "app-hopper-search-"));
  try {
    const file = path.join(directory, "companion.zip");
    await downloadCompanionArchive(release.zipUrl, file, maxBytes, fetcher, [
      "github.com",
      "release-assets.githubusercontent.com",
      "objects.githubusercontent.com",
    ]);
    return await readSearchArchive(file, release);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
