import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import ignore, { type Ignore } from "ignore";
import { runGit } from "../git/repository.js";
import { loadV2Config } from "../rules/config.js";
import { hashSortedEntries } from "./hashing.js";
import { toPosixPath } from "./paths.js";

const DEFAULT_IGNORES = [
  ".git/",
  ".codeatlas/",
  "node_modules/",
  "dist/",
  "build/",
  "coverage/",
  ".next/",
  "venv/",
  ".venv/",
  "__pycache__/",
  "vendor/",
  "target/",
  "codeatlas.html",
  "CODEATLAS.md",
  "CODEATLAS.mmd",
  "/codeatlas/",
];

const SECRET_IGNORES = [
  ".env",
  ".env.*",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_rsa",
  "id_ed25519",
  "credentials.*",
];

async function readOptional(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export interface IgnoreRules {
  fingerprint: string;
  ignores(relativePath: string, isDirectory?: boolean): boolean;
}

export async function loadIgnoreRules(repositoryRoot: string): Promise<IgnoreRules> {
  const [codeatlasignore, v2Config] = await Promise.all([
    readOptional(path.join(repositoryRoot, ".codeatlasignore")),
    loadV2Config(repositoryRoot),
  ]);
  const policyMatcher = ignore()
    .add(codeatlasignore)
    .add(v2Config.index.exclude)
    .add(DEFAULT_IGNORES)
    .add(SECRET_IGNORES);
  const gitMatchers = new Map<string, Ignore>();
  const ruleInputs = [JSON.stringify(["policy", codeatlasignore, v2Config.index.exclude, DEFAULT_IGNORES, SECRET_IGNORES])];

  function ignores(relativeFilePath: string, isDirectory = false): boolean {
    const normalized = toPosixPath(relativeFilePath).replace(/^\.\//, "").replace(/\/$/u, "");
    if (normalized === "") return false;
    const candidate = isDirectory ? `${normalized}/` : normalized;
    if (policyMatcher.ignores(candidate)) return true;

    // The nearest ancestor with an explicit rule wins. Sibling scopes cannot match.
    for (let slash = normalized.lastIndexOf("/"); slash > 0; slash = normalized.lastIndexOf("/", slash - 1)) {
      const result = gitMatchers.get(normalized.slice(0, slash))?.test(candidate.slice(slash + 1));
      if (result?.ignored === true) return true;
      if (result?.unignored === true) return false;
    }
    return gitMatchers.get("")?.ignores(candidate) ?? false;
  }

  async function loadGitignoreTree(directory: string, base: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    if (entries.some((entry) => entry.name === ".gitignore" && entry.isFile())) {
      const contents = await readOptional(path.join(directory, ".gitignore"));
      if (contents.length > 0) {
        gitMatchers.set(base, ignore().add(contents));
        ruleInputs.push(JSON.stringify(["gitignore", base, contents]));
      }
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const relative = base === "" ? entry.name : `${base}/${entry.name}`;
      if (!ignores(relative, true)) {
        await loadGitignoreTree(path.join(directory, entry.name), relative);
      }
    }
  }

  await loadGitignoreTree(repositoryRoot, "");
  return { fingerprint: hashSortedEntries(ruleInputs), ignores };
}

function hasCodeAtlasRule(content: string): boolean {
  return content
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .some((line) => line === ".codeatlas/" || line === "/.codeatlas/" || line === ".codeatlas");
}

async function appendCodeAtlasRule(filePath: string): Promise<void> {
  const current = await readOptional(filePath);
  const prefix = current.length === 0 || current.endsWith("\n") ? current : `${current}\n`;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${prefix}.codeatlas/\n`, "utf8");
}

/**
 * Keeps CodeAtlas state local by default. A caller must explicitly request the
 * shared repository .gitignore because that file may be tracked.
 */
export async function ensureCodeAtlasIgnored(
  repositoryRoot: string,
  shared = false,
  gitAvailable = true,
): Promise<boolean> {
  const sharedIgnorePath = path.join(repositoryRoot, ".gitignore");
  const sharedIgnore = await readOptional(sharedIgnorePath);
  if (hasCodeAtlasRule(sharedIgnore)) return false;

  if (shared) {
    await appendCodeAtlasRule(sharedIgnorePath);
    return true;
  }

  if (!gitAvailable) return false;

  const reportedExcludePath = (await runGit(
    repositoryRoot,
    ["rev-parse", "--git-path", "info/exclude"],
  )).trim();
  const excludePath = path.isAbsolute(reportedExcludePath)
    ? reportedExcludePath
    : path.resolve(repositoryRoot, reportedExcludePath);
  const localExclude = await readOptional(excludePath);
  if (hasCodeAtlasRule(localExclude)) return false;

  await appendCodeAtlasRule(excludePath);
  return true;
}
