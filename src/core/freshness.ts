import type { RepositoryInfo } from "../git/repository.js";
import { runGit } from "../git/repository.js";
import { mapWithConcurrency } from "./async.js";
import { discoverFiles, inspectRepositoryFile, type DiscoveredFile } from "./discovery.js";
import { hashFile, hashSortedEntries, sha256 } from "./hashing.js";
import type { IgnoreRules } from "./ignore.js";
import { toPosixPath } from "./paths.js";

export interface HashedWorkingFile {
  relativePath: string;
  contentHash: string;
}

export interface RepositoryFingerprint {
  fingerprint: string;
  headCommit: string;
  trackedHash: string;
  untrackedHash: string;
  indexHash: string;
}

export interface WorktreeSignature {
  signature: string;
  dirty: boolean;
  changedFiles: number;
  changedPaths: string[];
  trackedPaths: string[];
  untrackedPaths: string[];
  indexHash: string;
  statusOutput: string;
}

interface CachedHash {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  hash: string;
}

const worktreeHashCache = new Map<string, CachedHash>();

function splitNullDelimited(output: string): string[] {
  return output
    .split("\0")
    .map((entry) => toPosixPath(entry))
    .filter((entry) => entry.length > 0);
}

function indexPaths(output: string, ignoreRules: IgnoreRules): { tracked: string[]; inspect: string[] } {
  const tracked: string[] = [];
  const inspect: string[] = [];
  for (const entry of output.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const file = toPosixPath(entry.slice(tab + 1));
    if (file === "" || ignoreRules.ignores(file)) continue;
    tracked.push(file);
    const flag = entry[0];
    // Git can omit these from status. Symlink content can change through its target.
    if (flag === "S" || flag === flag?.toLowerCase() || entry.startsWith("120000 ", 2)) {
      inspect.push(file);
    }
  }
  return { tracked, inspect };
}

function porcelainPaths(output: string): {
  changedPaths: string[];
  untrackedPaths: string[];
} {
  const entries = output.split("\0");
  const changedPaths: string[] = [];
  const untrackedPaths: string[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined || entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const filePath = toPosixPath(entry.slice(3));
    if (filePath.length > 0) changedPaths.push(filePath);
    if (status === "??" && filePath.length > 0) untrackedPaths.push(filePath);
    if (status.includes("R") || status.includes("C")) {
      const originalPath = toPosixPath(entries[index + 1] ?? "");
      if (originalPath.length > 0) changedPaths.push(originalPath);
      index += 1;
    }
  }
  return { changedPaths, untrackedPaths };
}

async function cachedFileHash(file: DiscoveredFile, bypassCache = false): Promise<string> {
  const { absolutePath, sizeBytes, mtimeMs, ctimeMs } = file;
  const cached = worktreeHashCache.get(absolutePath);
  if (
    !bypassCache &&
    cached !== undefined &&
    cached.size === sizeBytes &&
    cached.mtimeMs === mtimeMs &&
    cached.ctimeMs === ctimeMs
  ) {
    return cached.hash;
  }
  const hash = await hashFile(absolutePath);
  worktreeHashCache.set(absolutePath, {
    size: sizeBytes,
    mtimeMs,
    ctimeMs,
    hash,
  });
  if (worktreeHashCache.size > 10_000) {
    worktreeHashCache.delete(worktreeHashCache.keys().next().value!);
  }
  return hash;
}

/**
 * Computes freshness from Git's changed-path index and hashes only dirty paths. This
 * avoids rediscovering and fingerprinting every repository file for each MCP request.
 */
export async function computeWorktreeSignature(
  repository: RepositoryInfo,
  ignoreRules: IgnoreRules,
  options: { bypassHashCache?: boolean } = {},
): Promise<WorktreeSignature> {
  if (!repository.gitAvailable) {
    const discovered = await discoverFiles(repository.root, ignoreRules);
    const trackedPaths = discovered.map((file) => file.relativePath);
    const entries = await mapWithConcurrency(discovered, 32, async (file) =>
      `${file.relativePath}:${await cachedFileHash(
        file,
        options.bypassHashCache === true,
      )}`,
    );
    const indexHash = hashSortedEntries(trackedPaths);
    return {
      signature: sha256(
        `${repository.headCommit}|${indexHash}|${hashSortedEntries(entries)}`,
      ),
      dirty: false,
      changedFiles: trackedPaths.length,
      changedPaths: trackedPaths,
      trackedPaths,
      untrackedPaths: [],
      indexHash,
      statusOutput: "",
    };
  }

  const [statusOutput, indexOutput] = await Promise.all([
    // A freshness check must not refresh the on-disk index while ls-files reads it.
    runGit(repository.root, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--renames"]),
    runGit(repository.root, ["ls-files", "--stage", "-v", "-z"]),
  ]);
  const status = porcelainPaths(statusOutput);
  const index = indexPaths(indexOutput, ignoreRules);
  const dirtyPaths = status.changedPaths.filter((filePath) => !ignoreRules.ignores(filePath));
  const changedPaths = [...new Set([
    ...dirtyPaths,
    ...index.inspect,
  ])].sort((left, right) => left.localeCompare(right));
  const entries = await mapWithConcurrency(changedPaths, 32, async (filePath) => {
    const file = await inspectRepositoryFile(repository.root, filePath, ignoreRules);
    return `${filePath}:${file === null ? "__deleted__" : await cachedFileHash(file, options.bypassHashCache)}`;
  });
  const indexHash = sha256(indexOutput);
  return {
    signature: sha256(
      `${repository.headCommit}|${indexHash}|${hashSortedEntries(entries)}`,
    ),
    dirty: dirtyPaths.length > 0,
    changedFiles: dirtyPaths.length,
    changedPaths,
    trackedPaths: index.tracked,
    untrackedPaths: status.untrackedPaths.filter((filePath) => !ignoreRules.ignores(filePath)),
    indexHash,
    statusOutput,
  };
}

export function repositoryFingerprintFromWorktree(
  repository: RepositoryInfo,
  files: readonly HashedWorkingFile[],
  worktree: WorktreeSignature,
): RepositoryFingerprint {
  const fileHashes = new Map(files.map((file) => [file.relativePath, file.contentHash]));
  const trackedHash = hashSortedEntries(
    worktree.trackedPaths.map((filePath) => `${filePath}:${fileHashes.get(filePath) ?? "__deleted__"}`),
  );
  const untrackedHash = hashSortedEntries(
    worktree.untrackedPaths.flatMap((filePath) => {
      const contentHash = fileHashes.get(filePath);
      return contentHash === undefined ? [] : [`${filePath}:${contentHash}`];
    }),
  );
  return {
    fingerprint: sha256(`${repository.headCommit}|${worktree.indexHash}|${trackedHash}|${untrackedHash}`),
    headCommit: repository.headCommit,
    trackedHash,
    untrackedHash,
    indexHash: worktree.indexHash,
  };
}

export async function computeRepositoryFingerprint(
  repository: RepositoryInfo,
  files: readonly HashedWorkingFile[],
  ignoreRules: IgnoreRules,
): Promise<RepositoryFingerprint> {
  if (!repository.gitAvailable) {
    const trackedEntries = files
      .map((file) => `${file.relativePath}:${file.contentHash}`)
      .sort((left, right) => left.localeCompare(right));
    const trackedPaths = files
      .map((file) => file.relativePath)
      .sort((left, right) => left.localeCompare(right));
    const trackedHash = hashSortedEntries(trackedEntries);
    const untrackedHash = hashSortedEntries([]);
    const indexHash = hashSortedEntries(trackedPaths);
    return {
      fingerprint: sha256(
        `${repository.headCommit}|${indexHash}|${trackedHash}|${untrackedHash}`,
      ),
      headCommit: repository.headCommit,
      trackedHash,
      untrackedHash,
      indexHash,
    };
  }

  const [trackedOutput, untrackedOutput, indexOutput] = await Promise.all([
    runGit(repository.root, ["ls-files", "--cached", "-z"]),
    runGit(repository.root, ["ls-files", "--others", "--exclude-standard", "-z"]),
    runGit(repository.root, ["ls-files", "--stage", "-v", "-z"]),
  ]);
  const fileHashes = new Map(files.map((file) => [file.relativePath, file.contentHash]));

  const trackedEntries = splitNullDelimited(trackedOutput)
    .filter((filePath) => !ignoreRules.ignores(filePath))
    .map((filePath) => `${filePath}:${fileHashes.get(filePath) ?? "__deleted__"}`);
  const untrackedEntries = splitNullDelimited(untrackedOutput)
    .filter((filePath) => !ignoreRules.ignores(filePath))
    .flatMap((filePath) => {
      const contentHash = fileHashes.get(filePath);
      return contentHash === undefined ? [] : [`${filePath}:${contentHash}`];
    });

  const trackedHash = hashSortedEntries(trackedEntries);
  const untrackedHash = hashSortedEntries(untrackedEntries);
  const indexHash = sha256(indexOutput);
  return {
    fingerprint: sha256(
      `${repository.headCommit}|${indexHash}|${trackedHash}|${untrackedHash}`,
    ),
    headCommit: repository.headCommit,
    trackedHash,
    untrackedHash,
    indexHash,
  };
}
