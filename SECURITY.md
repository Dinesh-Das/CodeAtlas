# Security Policy

## Reporting a vulnerability

Do not open a public issue containing exploit details, secrets, or private repository data.
Use [GitHub private vulnerability reporting](https://github.com/Dinesh-Das/CodeAtlas/security/advisories/new)
to contact the maintainers. Do not send exploit details through a public issue or discussion.

Include the affected version, operating system, reproduction steps, and impact. Remove all
real credentials and proprietary source from the report.

## Security model

CodeAtlas is local-first and performs no external telemetry, analytics, or source upload. The
internal `IndexTelemetry` component is local performance instrumentation only: timing, cache, and
memory measurements stay in-process or in repository-local build metadata and are never transmitted.
CodeAtlas excludes known secret-file paths from the index. Repository files, comments, and
documentation are untrusted input. Source snippets exposed over MCP are labeled
`untrusted_repository_content`.

`codeatlas build` writes local exports and snapshots that can include source excerpts and Git
patches with plaintext literals or complete newly added text files. New SQLite atlas records,
query-only exports, and MCP change and snapshot responses leave `source_diff` empty. Older
builds and backups may retain patches. Search text and evidence can still contain source.
Protect `.codeatlas/`, `codeatlas.html`, and generated agent context like the source repository and
review them before publishing.

Core indexing, IR generation, HTML generation, snapshots, rules, review, and deterministic
`codeatlas ask` retrieval make no network request. The CodeAtlas MCP server uses local stdio
transport. The current release has no built-in local or remote AI-provider transport; `ai.enabled`
defaults to `false`, and enabling that flag alone does not send source anywhere. Any future provider
must be explicitly enabled and document its outgoing context before it can transmit repository data.

Source, evidence, and untracked-diff readers resolve indexed paths against the real current
repository root and reject paths whose symlink or junction target resolves outside it. Source
responses are capped by `limits.maxSourceSnippetLines` and `limits.maxSourceSnippetBytes`,
including protection against a single oversized/minified line.

Every MCP packet identifies repository content as untrusted, declares that indexing is local-only,
and states that CodeAtlas returns evidence rather than invented answers. The MCP host or model may
send returned context to an external provider; that provider behavior is outside CodeAtlas and is
controlled by the user's MCP host configuration.

The index writer uses an exclusive repository-local SQLite lock that the operating system releases
if its owner exits. Structural, semantic, and search facts
advance atomically in one SQLite transaction. Architecture is computed outside that write lock and
published in a second atomic transaction carrying the structural generation it derives from. WAL
mode therefore lets readers see either the prior committed graph or a generation-labeled partial
state, never partially written rows; freshness gates require the generation appropriate to each
query and repair stale derived materialization when needed.

SQLite projections check their expected index generation inside each read transaction.
When a concurrent update invalidates a projection or source bytes disagree with the indexed
file hash, canonical tools can return `stale_generation` or `stale_evidence`. Retry without
a cursor. These checks do not lock the working tree during a request.

Framework adapters do not persist route or database-table string literal values. They retain
only cryptographic hashes alongside methods, structural identifiers, relationships, and source
evidence.

Documentation headings and intent-comment categories are indexed for architectural discovery.
Comment bodies are represented by hashes and source locations rather than copied into the graph;
the bounded source tool remains the explicit path for retrieving repository text.

Architecture history analysis never stores commit diffs or contributor identities. It persists
only bounded aggregate churn, commit/contributor counts, and the latest commit hash/date per file.

Users should still protect `.codeatlas/` with normal filesystem permissions. In a Git repository,
CodeAtlas excludes the directory locally by default; in filesystem mode there is no Git ignore
boundary. The database contains repository names, paths, symbol metadata, structural
relationships, and bounded evidence metadata.

CodeAtlas uses its bundled TypeScript compiler by default. Set
`CODEATLAS_TRUST_REPOSITORY_COMPILER=1` to load a compatible `typescript` package from a trusted
repository and use its compiler semantics. Only enable this option for installed dependencies you
trust to execute locally. `codeatlas doctor` reports the active compiler and any fallback reason.
