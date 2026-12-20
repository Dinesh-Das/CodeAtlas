import { readFile } from "node:fs/promises";
import path from "node:path";
import { CodeAtlasError } from "../core/errors.js";
import { sha256 } from "../core/hashing.js";
import { resolveExistingPathInside } from "../core/paths.js";
import type { AtlasEvidence } from "./models.js";

export interface EvidenceExcerpt {
  excerpt: string | null;
  status: AtlasEvidence["excerpt_status"];
}

export function createEvidenceId(input: {
  file: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  symbolId?: string | null;
  relationshipId?: string | null;
  resolutionIssueId?: string | null;
}): string {
  const identity = [
    input.file.replaceAll("\\", "/"),
    input.startLine,
    input.startColumn,
    input.endLine,
    input.endColumn,
    input.symbolId ?? "",
    input.relationshipId ?? "",
  ];
  if (input.resolutionIssueId !== undefined && input.resolutionIssueId !== null) {
    identity.push(input.resolutionIssueId);
  }
  return `evidence:${sha256(identity.join(":"))}`;
}

export class EvidenceExcerptReader {
  private readonly hashes = new Map<string, string>();
  private readonly linesByFile = new Map<string, string[] | null>();
  private readonly pendingLinesByFile = new Map<string, Promise<string[] | null>>();

  constructor(
    private readonly repositoryRoot: string,
    private readonly maxLines = 4,
    private readonly maxBytes = 1_000,
  ) {}

  private async loadLines(file: string): Promise<string[] | null> {
    const cached = this.linesByFile.get(file);
    if (cached !== undefined || this.linesByFile.has(file)) return cached ?? null;
    let pending = this.pendingLinesByFile.get(file);
    if (pending === undefined) {
      pending = (async () => {
        const absolutePath = await resolveExistingPathInside(
          this.repositoryRoot,
          path.resolve(this.repositoryRoot, file),
        );
        if (absolutePath === null) return null;
        try {
          const bytes = await readFile(absolutePath);
          this.hashes.set(file, sha256(bytes));
          return bytes.toString("utf8").split(/\r?\n/u);
        } catch {
          return null;
        }
      })();
      this.pendingLinesByFile.set(file, pending);
    }
    try {
      const lines = await pending;
      this.linesByFile.set(file, lines);
      return lines;
    } finally {
      if (this.pendingLinesByFile.get(file) === pending) this.pendingLinesByFile.delete(file);
    }
  }

  async read(file: string, startLine: number, endLine: number, expectedHash?: string | null): Promise<EvidenceExcerpt> {
    const lines = await this.loadLines(file);
    if (lines === null) return { excerpt: null, status: "unavailable" };
    if (expectedHash != null && this.hashes.get(file) !== expectedHash) {
      throw new CodeAtlasError("Source changed after indexing. Retry the request.", {
        code: "stale_evidence",
        recoverable: true,
        nextActions: ["Retry the request to refresh source evidence."],
      });
    }
    const first = Math.max(0, startLine - 1);
    const last = Math.min(lines.length, Math.max(startLine, endLine), first + this.maxLines);
    const value = lines.slice(first, last).join("\n").trimEnd();
    const lineTruncated = last < Math.min(lines.length, Math.max(startLine, endLine));
    if (Buffer.byteLength(value, "utf8") <= this.maxBytes) {
      return { excerpt: value, status: lineTruncated ? "truncated" : "complete" };
    }
    return {
      excerpt: `${Buffer.from(value, "utf8").subarray(0, this.maxBytes).toString("utf8")}…`,
      status: "truncated",
    };
  }

  async excerpt(file: string, startLine: number, endLine: number): Promise<string | null> {
    return (await this.read(file, startLine, endLine)).excerpt;
  }
}

export function evidenceKind(provenance: string): AtlasEvidence["kind"] {
  if (provenance === "CONFIG" || provenance === "USER_DEFINED") return "config";
  if (provenance === "GIT") return "git";
  if (provenance === "LLM") return "documentation";
  return "source";
}
