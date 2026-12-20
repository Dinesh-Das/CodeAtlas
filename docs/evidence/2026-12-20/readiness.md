# CodeAtlas 0.11.0-beta.1 on Windows

The [Windows results](windows.json) cover ten independent Git commits across all six
supported languages on Node 24.12.0 x64. Each run packed the candidate, installed it in a
temporary consumer, built the target in a clean clone, and checked the architecture answer
and relationship thresholds. All ten passed. The three Windows slots in
[`release-evidence.json`](../../../release-evidence.json) use these results.

The four Linux and three macOS records are older than 90 days. Use the **Stable Release
Evidence** workflow with `refresh_pins` to renew the matrix on the original runners.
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
