import { lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { IgnoreRules } from "./ignore.js";
import { isPathInside, relativePath, resolveExistingPathInside } from "./paths.js";

export interface DiscoveredFile {
  absolutePath: string;
  relativePath: string;
  sizeBytes: number;
  mtimeMs: number;
  ctimeMs: number;
}

export async function inspectRepositoryFile(
  repositoryRoot: string,
  filePath: string,
  ignoreRules: IgnoreRules,
): Promise<DiscoveredFile | null> {
  if (ignoreRules.ignores(filePath)) return null;
  const absolutePath = await resolveExistingPathInside(repositoryRoot, path.resolve(repositoryRoot, filePath));
  if (absolutePath === null || ignoreRules.ignores(relativePath(repositoryRoot, absolutePath))) return null;
  try {
    const metadata = await stat(absolutePath);
    if (!metadata.isFile()) return null;
    return {
      absolutePath,
      relativePath: filePath,
      sizeBytes: metadata.size,
      mtimeMs: metadata.mtimeMs,
      ctimeMs: metadata.ctimeMs,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function discoverFiles(
  repositoryRoot: string,
  ignoreRules: IgnoreRules,
): Promise<DiscoveredFile[]> {
  const rootRealPath = await realpath(repositoryRoot);
  const files: DiscoveredFile[] = [];
  const visitedDirectories = new Set<string>();

  async function visit(directoryPath: string): Promise<void> {
    const directoryRealPath = await realpath(directoryPath);
    if (!isPathInside(rootRealPath, directoryRealPath) || visitedDirectories.has(directoryRealPath)) {
      return;
    }
    if (ignoreRules.ignores(relativePath(rootRealPath, directoryRealPath), true)) return;
    visitedDirectories.add(directoryRealPath);

    const entries = await readdir(directoryPath, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const absolutePath = path.join(directoryPath, entry.name);
      const relative = relativePath(repositoryRoot, absolutePath);
      if (entry.isSymbolicLink()) {
        if (ignoreRules.ignores(relative)) continue;
        const target = await realpath(absolutePath).catch(() => null);
        if (target === null || !isPathInside(rootRealPath, target)) continue;
        const targetStat = await stat(target);
        if (targetStat.isDirectory()) {
          if (!ignoreRules.ignores(relative, true)) await visit(absolutePath);
        } else if (targetStat.isFile() && !ignoreRules.ignores(relativePath(rootRealPath, target))) {
          files.push({
            absolutePath: target,
            relativePath: relative,
            sizeBytes: targetStat.size,
            mtimeMs: targetStat.mtimeMs,
            ctimeMs: targetStat.ctimeMs,
          });
        }
        continue;
      }

      if (entry.isDirectory()) {
        if (!ignoreRules.ignores(relative, true)) await visit(absolutePath);
      } else if (entry.isFile() && !ignoreRules.ignores(relative)) {
        const physicalPath = path.join(directoryRealPath, entry.name);
        if (ignoreRules.ignores(relativePath(rootRealPath, physicalPath))) continue;
        const entryLstat = await lstat(physicalPath);
        if (!entryLstat.isFile()) continue;
        files.push({
          absolutePath: physicalPath,
          relativePath: relative,
          sizeBytes: entryLstat.size,
          mtimeMs: entryLstat.mtimeMs,
          ctimeMs: entryLstat.ctimeMs,
        });
      }
    }
  }

  await visit(repositoryRoot);
  return files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}
