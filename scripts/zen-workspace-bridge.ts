import { createHash } from "node:crypto";
import { access, writeFile } from "node:fs/promises";
import path from "node:path";
import { compileBrowserScript } from "./compile-browser-script";
import {
  defaultZenResources,
  installZenWorkspaceBridge,
  removeZenWorkspaceBridge,
  zenBridgeFiles,
  zenBridgeMarker,
} from "../src/browsers/zen-workspace-files";

async function main() {
  const root = path.resolve(__dirname, "..");
  const args = process.argv.slice(2);
  const action = args[0];
  const targetIndex = args.indexOf("--resources");
  const resources = targetIndex >= 0 ? args[targetIndex + 1] : defaultZenResources;
  if (!resources || !["install", "remove", "status", "bundle"].includes(action)) {
    throw new Error(
      "Usage: node --import tsx scripts/zen-workspace-bridge.ts install|remove|status|bundle [--resources PATH]",
    );
  }
  const { config, prefs } = zenBridgeFiles(resources);
  if (action === "status") {
    const exists = (file: string) =>
      access(file).then(
        () => true,
        () => false,
      );
    console.log(JSON.stringify({ config: await exists(config), loader: await exists(prefs) }));
  } else if (action === "remove") {
    await removeZenWorkspaceBridge(resources);
    console.log("Removed. Restart Zen to unload the bridge.");
  } else {
    const source = compileBrowserScript(path.join(root, "companion/zen-workspace-bridge/bridge.ts"));
    const content = zenBridgeMarker + "\n" + source;
    if (action === "bundle") {
      await writeFile(path.join(root, "assets", path.basename(config)), content);
      console.log("Workspace Bridge SHA-256", createHash("sha256").update(content).digest("hex"));
      return;
    }
    await installZenWorkspaceBridge(resources, content);
    console.log("Installed. Restart Zen. Requires the Zen companion to be loaded separately.");
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
