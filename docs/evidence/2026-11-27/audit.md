# CodeAtlas codebase audit

Baseline `43dc7ca`, exercised on Windows x64 with Node 24.12.0. The review covered discovery, parsing and resolution, incremental indexing, SQLite, architecture analysis, context generation, CLI and MCP, exports, evaluations, and release tooling. The findings below reflect the source and workloads examined. Parser and resolver behavior across arbitrary repositories remains open-ended.

## Fixed

| Severity | Finding | Repair |
| --- | --- | --- |
| High | Repository analysis loaded the target's TypeScript package before checking compiler compatibility. | Use the bundled compiler by default. Require `CODEATLAS_TRUST_REPOSITORY_COMPILER=1` for the repository compiler and invalidate the index when this preference changes. |
| High | Incremental discovery could follow a replaced directory outside the repository. The control-flow reader also lacked the containment check used by evidence readers. | Check resolved paths before incremental reads and control-flow parsing. Apply ignore rules to resolved source targets during discovery. |
| High | Changing an ignore rule could leave a newly excluded file in SQLite or fail to discover a newly included file. | Fingerprint the effective ignore inputs and reconcile the file inventory when they change. |
| Medium | Incremental indexing hashed decoded text for some files, making its results disagree with full reconciliation on invalid UTF-8 bytes. | Hash the original bytes and refresh file hashes from older indexes. Omit synthesized text patches for binary additions. |
| Medium | Fast freshness checks could miss changes to files flagged `skip-worktree`, or to the targets of tracked file symlinks. | Inspect those candidates explicitly. Bound file hashing to 32 concurrent operations. |
| Medium | Loading graph tables or atlas sections during a rebuild could read rows from different SQLite generations. | Read each graph or atlas from a single SQLite snapshot. Close full-status database handles on failures. |
| Medium | `build` failed before the first Git commit. Input refs were also passed through without requiring commit objects. | Build unborn repositories from the current worktree and resolve explicit refs as commits. Disable external diff drivers and text conversion for source patches. |
| Medium | Snapshot comparison failed with a stack overflow on deep graphs. | Share iterative cycle detection with architecture analysis. A regression test covers a 15,000-node cycle. |
| Medium | Failed concurrent work could return control to its caller while sibling operations were still running. A failed atomic write could also leave a temporary file. | Drain active workers before returning the first failure, stop scheduling queued work, and clean up failed writes. |
| Medium | Change-context planning rebuilt the same dependency indexes for each candidate. Git change projection also rescanned the symbol list for each changed file and launched every diff at once. | Reuse impact indexes, pregroup symbols by file, and bound concurrent Git diff and evidence reads. |
| Medium | Every ignore check walked all loaded sibling rule sets. Indexing also repeated Git status work. | Check only ancestor rule sets, skip missing `.gitignore` reads, run the read-only freshness commands concurrently, and reuse status output within an index refresh. |

## Performance measurements

Three alternating baseline and updated runs of the existing `scripts/benchmark.mjs --profile smoke` workload. The fixture contains 10,000 generated lines across 100 source files. Summary values are medians of the three measured runs. All three search comparisons retained identical ordering in every run.

| Metric | Baseline | Updated |
| --- | ---: | ---: |
| Cold index | 1,375.50 ms | 1,302.19 ms |
| Warm canonical search p95 | 235.18 ms | 212.90 ms |
| Canonical search freshness phase p95 | 220.59 ms | 196.38 ms |
| Warm change-context p95 | 343.15 ms | 325.48 ms |

The ranges overlap on these end-to-end measurements. One updated change-context run reached 432.19 ms p95. Freshness remains the largest share of warm canonical search latency.

The isolated change-context impact workload used an existing CodeAtlas snapshot (`worktree-69edd2aa34afa2ee`) with 7,857 symbols and 32,876 relationships. It described the first 12 distinct call targets in relationship order at depth 4 and limit 30, using old per-target calls and the new shared analyzer. All results were deeply equal. Across seven alternating samples the median fell from 238.46 ms to 19.59 ms, a 12.2× speedup for that operation. The snapshot was from a dirty working tree, which limits exact reproduction from a Git ref alone.

## Remaining findings

| Priority | Finding |
| --- | --- |
| High | The complete Git patch can enter local builds and the cached atlas. A patch can include complete new files and plaintext literals. The privacy documentation now reflects this behavior. A patch-size and excerpt-retention policy needs a product decision because consumers use the full patch. |
| High | Request-wide generation consistency still needs work. Individual atlas loads now use one SQLite snapshot, while several MCP tools combine multiple store calls and read working-tree evidence afterward. A concurrent edit or publish can still cause those stages to observe different states. |
| Medium | Full atlas materialization and source evidence still read and retain whole files. Snippet output limits apply after the read. A large or minified file can consume substantial memory despite a small response. |
| Medium | Git fast freshness and full discovery still have different inputs for some checkouts. Internal directory aliases and untracked files hidden by Git's local or global exclusions need parity fixtures and a unified enumeration contract. |
| Medium | Indexed substring search scans stored text and caps candidate hydration before final lexical ranking. The existing parity workload covers three queries. Broad queries beyond the hydration cap can still omit stronger results. |
| Medium | Changes that trigger TypeScript program construction and framework projection still require substantial work in large repositories. The smoke fixture measures local behavior and leaves cross-platform, large-monorepo and provider-outcome evidence open. |

## Verification

`npm run release:check` passed, including 256 tests in 53 files, the npm advisory audit, verification of 30 pinned evaluation tasks, the provider harness dry run, distribution checks, an installed-package smoke test, and the prerelease artifact gate. The stable gate still requires a paired held-out provider evaluation.

`npm run test:coverage` passed at 85.35% statements, 72.61% branches, 85.84% functions, and 87.92% lines.
