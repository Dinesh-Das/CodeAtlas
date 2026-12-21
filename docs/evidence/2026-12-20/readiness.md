# CodeAtlas 0.11.0-beta.1 on Windows

The [Windows results](windows.json) cover ten independent Git commits across all six
supported languages on Node 24.12.0 x64. Each run packed the candidate, installed it in a
temporary consumer, built the target in a clean clone, and checked the architecture answer
and relationship thresholds. All ten passed. The three Windows slots in
[`release-evidence.json`](../../../release-evidence.json) use these results.

## Linux and macOS follow-up on 21 December 2026

All seven renewals passed on the original runners at CodeAtlas revision
[`1910910`](https://github.com/Dinesh-Das/CodeAtlas/commit/1910910fa44d0116e1260c9d3dd318d7be9ffd95).
Each job checked the package SHA-256 before installation. The resulting records in
[`release-evidence.json`](../../../release-evidence.json) retain the original repository commits.

| Runner | GitHub Actions runs |
| --- | --- |
| Linux | [Ajv](https://github.com/Dinesh-Das/CodeAtlas/actions/runs/50717532513), [MCP TypeScript SDK](https://github.com/Dinesh-Das/CodeAtlas/actions/runs/50717542508), [Python sample project](https://github.com/Dinesh-Das/CodeAtlas/actions/runs/50717546560), [Go examples](https://github.com/Dinesh-Das/CodeAtlas/actions/runs/50717550209) |
| macOS | [Chalk](https://github.com/Dinesh-Das/CodeAtlas/actions/runs/50717535939), [Ky](https://github.com/Dinesh-Das/CodeAtlas/actions/runs/50717539267), [mdBook](https://github.com/Dinesh-Das/CodeAtlas/actions/runs/50717553964) |

The held-out suite passed fixture validation and matched the registered digest. No scored
provider responses or independent review were collected. Stable release remains blocked.

## Large repository

The real-repository benchmark exercised freeCodeCamp at
`675dd0621db07ffa3622776749edf0714cffd1a0` on Windows using a 5,120 MiB Node heap
limit. The checkout contained 222,160 lines in 1,188 JavaScript and TypeScript files.
Other tests were running on the host, so timings are suitable for the absolute budgets
but do not isolate performance changes since the previous measurement. The benchmark
ran before the final SQLite query guards and change-resource handling were complete.
It measures indexing and the graph packet queries in `scripts/benchmark-real.mjs`.

| Measurement | Observed | Maximum |
| --- | ---: | ---: |
| Cold index | 292.14 s | 600 s |
| Peak resident memory during cold index | 2,521.9 MiB | 6,144 MiB |
| Database | 682 MiB | 1,024 MiB |
| Search p95 | 17.06 ms | 100 ms |
| Impact p95 | 164.03 ms | 300 ms |
| Freshness p95 | 1,391.25 ms | 5,000 ms |

The index reported ten files with parse diagnostics. Replaying the language adapters
on the original checkout reproduced nine TypeScript test files with generic
`importOriginal<typeof import(...)>()` calls and a TSX link in
`client/src/components/Footer/index.tsx` at line 199. Treat relationships in those
files as potentially incomplete. The performance check does not establish parser accuracy.
