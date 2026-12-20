import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const execFile = promisify(execFileCallback);
const repositoryRoot = process.cwd();
const packageMetadata = JSON.parse(
  await readFile(path.join(repositoryRoot, "package.json"), "utf8"),
);
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "codeatlas-package-"));

function progress(message) {
  process.stdout.write(`→ ${message}\n`);
}

async function run(command, args, cwd) {
  return execFile(command, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
    timeout: 180_000,
  });
}

async function runNpm(args, cwd) {
  const npmCli = process.env.npm_execpath;
  if (npmCli !== undefined && npmCli.length > 0) {
    return run(process.execPath, [npmCli, ...args], cwd);
  }
  return run("npm", args, cwd);
}

try {
  progress("Packing the publishable artifact");
  const { stdout: packedOutput } = await runNpm(
    ["pack", "--json", "--silent", "--pack-destination", temporaryRoot],
    repositoryRoot,
  );
  const packed = JSON.parse(packedOutput);
  const packageResult = packed[0];
  if (packageResult === undefined) throw new Error("npm pack did not return a package result.");

  const paths = new Set(packageResult.files.map((file) => file.path));
  for (const required of [
    "package.json",
    "README.md",
    "LICENSE",
    "SECURITY.md",
    "CHANGELOG.md",
    "dist/cli/index.js",
    "dist/api.js",
    "dist/api.d.ts",
    "examples/mcp-config.json",
    "examples/vscode-mcp.json",
    "examples/copilot-mcp.json",
    "examples/README.md",
    "server.json",
    "compatibility.json",
  ]) {
    if (!paths.has(required)) throw new Error(`Packed package is missing ${required}.`);
  }
  for (const forbidden of [
    "src/",
    "tests/",
    "Requirements_",
    "dist/mcp/packet.",
    "RELEASING.md",
    "CODE_OF_CONDUCT.md",
    "ROADMAP.md",
  ]) {
    if ([...paths].some((filePath) => filePath.startsWith(forbidden))) {
      throw new Error(`Packed package contains forbidden or stale path prefix ${forbidden}.`);
    }
  }

  const fixtureRoot = path.join(temporaryRoot, "consumer");
  await mkdir(path.join(fixtureRoot, "src"), { recursive: true });
  await writeFile(
    path.join(fixtureRoot, "package.json"),
    `${JSON.stringify({ name: "codeatlas-package-smoke", private: true }, null, 2)}\n`,
    "utf8",
  );
  await writeFile(
    path.join(fixtureRoot, "src", "checkout.ts"),
    "export function checkout(): boolean { return true; }\n",
    "utf8",
  );
  await run("git", ["init", "-b", "main"], fixtureRoot);
  await run("git", ["config", "user.name", "CodeAtlas Package Smoke"], fixtureRoot);
  await run("git", ["config", "user.email", "codeatlas@example.invalid"], fixtureRoot);
  await run("git", ["add", "."], fixtureRoot);
  await run("git", ["commit", "-m", "package smoke fixture"], fixtureRoot);

  const tarballPath = path.join(temporaryRoot, packageResult.filename);
  const firstAnswerStartedAt = Date.now();
  progress("Installing the tarball in a disposable consumer");
  await runNpm([
    "install",
    "--save-dev",
    "--prefer-offline",
    "--no-audit",
    "--no-fund",
    tarballPath,
  ], fixtureRoot);
  const execute = (...args) => {
    progress(`Running codeatlas ${args[0] ?? "command"}`);
    return runNpm(
      ["exec", "--yes=false", "--", "codeatlas", ...args],
      fixtureRoot,
    );
  };
  progress("Running the installed CLI");
  const { stdout: apiOutput } = await run(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      "import('@dinesh-das/codeatlas').then(api => process.stdout.write(String(['buildRepository', 'compactChangeContext', 'expandCompactContext'].every(name => typeof api[name] === 'function'))))",
    ],
    fixtureRoot,
  );
  if (apiOutput !== "true") throw new Error("Installed package did not expose the public API.");
  const { stdout: versionOutput } = await execute("--version");
  if (versionOutput.trim() !== packageMetadata.version) {
    throw new Error(
      `Installed CLI reported ${versionOutput.trim()} instead of ${packageMetadata.version}.`,
    );
  }

  await execute("init", fixtureRoot);
  const { stdout: statusOutput } = await execute("status", "--json", fixtureRoot);
  const status = JSON.parse(statusOutput);
  if (status.synchronized !== true || status.symbols < 1) {
    throw new Error("Installed CLI did not create a synchronized structural index.");
  }
  const localExclude = await readFile(path.join(fixtureRoot, ".git", "info", "exclude"), "utf8");
  if (!localExclude.split(/\r?\n/u).includes(".codeatlas/")) {
    throw new Error("Installed CLI did not exclude .codeatlas/ through Git info/exclude.");
  }
  const { stdout: trackedIgnoreStatus } = await run(
    "git",
    ["status", "--short", "--", ".gitignore"],
    fixtureRoot,
  );
  if (trackedIgnoreStatus.trim() !== "") {
    throw new Error("Installed CLI unexpectedly modified the repository .gitignore.");
  }
  const { stdout: overviewOutput } = await execute("overview", fixtureRoot);
  if (!overviewOutput.includes("Ask your coding agent")) {
    throw new Error("Installed CLI did not produce the direct architecture overview.");
  }
  const firstAnswerMs = Date.now() - firstAnswerStartedAt;
  if (firstAnswerMs > 180_000) {
    throw new Error(`Install-to-first-answer exceeded three minutes: ${firstAnswerMs} ms.`);
  }
  const { stdout: compactOutput } = await execute(
    "context", "Change checkout behavior", fixtureRoot,
    "--format", "compact", "--evidence", "references", "--budget", "6000",
  );
  const compactContext = JSON.parse(compactOutput);
  if (compactContext.format !== "codeatlas.compact.v1" ||
      compactContext.context?.evidence_mode !== "references" ||
      Buffer.byteLength(compactOutput.trim()) > 6_000 || compactOutput.includes("function checkout")) {
    throw new Error("Installed CLI did not produce a bounded compact source-reference brief.");
  }
  const { stdout: answerOutput } = await execute(
    "ask",
    "Explain the repository architecture and where an AI coding agent should start.",
    fixtureRoot,
    "--json",
  );
  const answer = JSON.parse(answerOutput);
  if (
    !answer.answer.includes("Start with") ||
    !Array.isArray(answer.claims) ||
    answer.claims.length === 0 ||
    !Array.isArray(answer.evidence) ||
    answer.evidence.length === 0 ||
    answer.evidence.some((item) => /(?:^|\/)(?:tests?|fixtures?|examples?|scripts?)(?:\/|$)/iu.test(item.file))
  ) {
    throw new Error("Installed CLI did not produce a relevant, production-scoped architecture answer.");
  }
  await execute("setup", "--all", "--dry-run", fixtureRoot);
  progress("Querying the installed MCP server over stdio");
  const client = new Client({ name: "codeatlas-package-smoke", version: packageMetadata.version });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      path.join(fixtureRoot, "node_modules", packageMetadata.name, packageMetadata.bin.codeatlas),
      "mcp", fixtureRoot,
    ],
    cwd: fixtureRoot,
  });
  try {
    await client.connect(transport);
    const search = await client.callTool({ name: "search", arguments: { query: "checkout", limit: 5 } });
    const target = search.structuredContent?.results?.find((symbol) =>
      symbol.name === "checkout" && symbol.file === "src/checkout.ts");
    if (search.isError || !target?.id) throw new Error("Installed MCP search missed the fixture symbol.");
    const proof = await client.callTool({ name: "get_evidence", arguments: { target: target.id } });
    if (proof.isError || !proof.structuredContent?.evidence?.some((item) =>
      item.file === "src/checkout.ts" && item.excerpt?.includes("function checkout"))) {
      throw new Error("Installed MCP server could not retrieve evidence for a search result.");
    }
  } finally {
    await client.close();
  }
  const { stdout: reportOutput } = await execute("report", fixtureRoot);
  const report = JSON.parse(reportOutput);
  if (
    report.schema_version !== "1.0" ||
    report.performance?.samples !== 25 ||
    report.privacy?.passed !== true ||
    reportOutput.includes("function checkout")
  ) {
    throw new Error("Installed CLI did not produce a source-free local proof report.");
  }

  process.stdout.write(
      `✓ Packed ${packageResult.filename} (${packageResult.entryCount} files)\n` +
      `✓ Installed ${packageMetadata.name} and ran codeatlas ${packageMetadata.version}\n` +
      `✓ Reached the first architecture answer in ${(firstAnswerMs / 1_000).toFixed(1)} seconds\n` +
      "✓ Initialized and queried a disposable Git repository\n",
  );
} finally {
  await rm(temporaryRoot, { recursive: true, force: true, maxRetries: 5 });
}
