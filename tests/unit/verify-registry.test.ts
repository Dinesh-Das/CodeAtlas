import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { checkMcp, verifyNpm } from "../../scripts/verify-registry.mjs";

vi.mock("node:timers/promises", () => ({
  setTimeout: async (ms: number) => vi.setSystemTime(Date.now() + ms),
}));

const version = "1.0.0-beta.1";
const metadata = {
  name: "@dinesh-das/codeatlas",
  mcpName: "io.github.dinesh-das/codeatlas",
  version,
  dist: { tarball: `https://registry.npmjs.org/@dinesh-das/codeatlas/-/codeatlas-${version}.tgz` },
};
const server = {
  name: metadata.mcpName, version,
  packages: [{
    identifier: metadata.name, registryType: "npm", version,
    transport: { type: "stdio" }, packageArguments: [{ value: "mcp" }],
  }],
};
const manifest = Buffer.from(JSON.stringify(server));
function pack() {
  const root = mkdtempSync(join(tmpdir(), "codeatlas-registry-"));
  try {
    mkdirSync(join(root, "package"));
    writeFileSync(join(root, "package/server.json"), manifest);
    return execFileSync("tar", ["-czf", "-", "package/server.json"], { cwd: root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const tarball = pack();
const artifact = {
  codeAtlasVersion: version,
  packageSha256: createHash("sha256").update(tarball).digest("hex"),
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits beyond two minutes for metadata and retries the tarball separately", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  const request = vi.fn(async (url: string) => {
    const elapsed = Date.now() - start;
    if (url === metadata.dist.tarball) {
      return elapsed < 360_000 ? new Response(null, { status: 404 }) : new Response(tarball);
    }
    return elapsed < 180_000 ? new Response(null, { status: 503 }) : Response.json(metadata);
  });
  vi.stubGlobal("fetch", request);
  await verifyNpm(version, artifact, manifest);
  expect(Date.now() - start).toBe(360_000);
});

it("stops at a shared deadline and fails immediately on a bad checksum or manifest", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  const request = vi.fn()
    .mockRejectedValueOnce(new TypeError("connection reset"))
    .mockResolvedValueOnce(Response.json(metadata))
    .mockImplementation(async () => new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", request);
  await expect(verifyNpm(version, artifact, manifest, 20_000)).rejects.toThrow("Timed out");
  expect(Date.now() - start).toBe(20_000);
  request.mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(new Response("wrong"));
  await expect(verifyNpm(version, artifact, manifest)).rejects.toThrow("SHA-256");
  request.mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(new Response(tarball));
  await expect(verifyNpm(version, artifact, Buffer.from("wrong"))).rejects.toThrow("server.json");
  expect(Date.now() - start).toBe(20_000);
});

it("only treats a missing exact MCP version as permission to publish", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ server }))
    .mockResolvedValueOnce(Response.json({ server: { ...server, version: "1.0.0" } }))
    .mockResolvedValueOnce(Response.json(null))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", request);
  expect(await checkMcp(version, true)).toBe(false);
  expect(request.mock.calls[0]![0]).toContain(`io.github.dinesh-das%2Fcodeatlas/versions/${version}`);
  expect(await checkMcp(version, true)).toBe(true);
  await expect(checkMcp(version, true)).rejects.toThrow("Unexpected MCP");
  await expect(checkMcp(version, true)).rejects.toThrow("Unexpected MCP");
  await expect(checkMcp(version, true)).rejects.toThrow("HTTP 403");
});
