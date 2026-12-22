import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const packageName = "@dinesh-das/codeatlas";
const serverName = "io.github.Dinesh-Das/codeatlas";

// Retry only reads. A failed verification must never replay either publication.
async function registryRead(url, deadline, { binary = false, allowMissing = false } = {}) {
  let reason = "deadline exceeded";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(Math.min(30_000, Math.max(1, deadline - Date.now()))),
        headers: { "Cache-Control": "no-cache" },
      });
      if (response.ok) {
        return binary ? Buffer.from(await response.arrayBuffer()) : await response.json();
      }
      await response.body?.cancel();
      if (allowMissing && response.status === 404) return undefined;
      reason = `HTTP ${response.status}`;
      if (![404, 408, 429].includes(response.status) && response.status < 500) {
        throw new Error(`${url} returned ${reason}`);
      }
    } catch (error) {
      if (!(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
      reason = error.message;
    }
    const delay = Math.min(15_000, deadline - Date.now());
    if (delay <= 0) break;
    console.warn(`${url} unavailable (${reason}). Retrying in ${delay / 1000}s.`);
    await sleep(delay);
  }
  throw new Error(`Timed out waiting for ${url} (${reason}).`);
}

export async function verifyNpm(version, artifact, manifest, timeoutMs = 15 * 60_000) {
  if (artifact.codeAtlasVersion !== version || !/^[a-f0-9]{64}$/u.test(artifact.packageSha256)) {
    throw new Error("The release artifact does not match the requested version.");
  }
  const deadline = Date.now() + timeoutMs;
  const npm = "https://registry.npmjs.org";
  const metadata = await registryRead(`${npm}/${packageName}/${version}`, deadline);
  const tarball = `${npm}/${packageName}/-/codeatlas-${version}.tgz`;
  if (metadata.name !== packageName || metadata.version !== version ||
      metadata.mcpName !== serverName || metadata.dist?.tarball !== tarball) {
    throw new Error("Unexpected npm package, version, MCP name or tarball URL.");
  }
  const bytes = await registryRead(tarball, deadline, { binary: true });
  if (createHash("sha256").update(bytes).digest("hex") !== artifact.packageSha256) {
    throw new Error("Published tarball differs from the release SHA-256.");
  }
  // BSD tar can close stdin before Node finishes writing the archive on macOS.
  const dir = await mkdtemp(join(tmpdir(), "codeatlas-npm-"));
  try {
    const archive = join(dir, "package.tgz");
    await writeFile(archive, bytes);
    const packed = execFileSync("tar", ["-xzOf", archive, "package/server.json"]);
    if (!packed.equals(manifest)) throw new Error("The npm and tagged server.json files differ.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  console.log(`Verified ${packageName}@${version} and its packaged server.json.`);
}

export async function checkMcp(version, allowMissing = false) {
  const url = `https://registry.modelcontextprotocol.io/v0.1/servers/${encodeURIComponent(serverName)}/versions/${version}`;
  const record = await registryRead(url, Date.now() + 5 * 60_000, { allowMissing });
  if (record === undefined && allowMissing) return false;
  const server = record?.server;
  if (server?.name !== serverName || server.version !== version ||
      !server.packages?.some((pkg) => pkg.registryType === "npm" && pkg.identifier === packageName &&
        pkg.version === version && pkg.transport?.type === "stdio" && pkg.packageArguments?.[0]?.value === "mcp")) {
    throw new Error(`Unexpected MCP Registry entry at ${url}.`);
  }
  console.log(`Verified ${url}`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = process.env.RELEASE_TAG ?? "";
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(tag)) throw new Error("Invalid release tag.");
  const version = tag.slice(1);
  if (process.argv[2] === "prepare") {
    const root = process.env.RELEASE_DIR ?? ".";
    const evidence = JSON.parse(await readFile(join(root, "release-evidence.json"), "utf8"));
    const manifest = await readFile(join(root, "server.json"));
    const server = JSON.parse(manifest.toString("utf8"));
    if (server.name !== serverName || server.version !== version ||
        server.packages?.[0]?.identifier !== packageName || server.packages[0].version !== version) {
      throw new Error("Unexpected tagged MCP manifest.");
    }
    await verifyNpm(version, evidence.releaseArtifact, manifest);
    const exists = await checkMcp(version, true);
    await appendFile(process.env.GITHUB_OUTPUT, `publish=${!exists}\n`);
  } else if (process.argv[2] === "confirm") {
    await checkMcp(version);
  } else {
    throw new Error("Expected prepare or confirm.");
  }
}
