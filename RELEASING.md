# Releasing CodeAtlas

CodeAtlas publishes the public npm package `@dinesh-das/codeatlas` from
`.github/workflows/release.yml`. The package is scoped because the unscoped `codeatlas` name is
owned by an unrelated project. The installed executable is still `codeatlas`.

- npm: <https://www.npmjs.com/package/@dinesh-das/codeatlas>
- GitHub: <https://github.com/Dinesh-Das/CodeAtlas>

## One-time npm setup

1. Create or obtain publish access to the npm scope `@dinesh-das`.
2. In the npm package settings, configure a GitHub Actions trusted publisher for repository
   `Dinesh-Das/CodeAtlas` and workflow filename `release.yml`.
3. Do not add a long-lived npm automation token. The workflow uses GitHub OIDC with
   `id-token: write`; npm generates provenance automatically for eligible public packages.

## Release checklist

1. Keep `package.json`, `package-lock.json`, `src/version.ts`, `server.json`, and
   `compatibility.json` synchronized, and add the dated semantic version to `CHANGELOG.md`.
2. Run `npm ci` followed by `npm run release:check`. Every release, including a prerelease,
   must bind `releaseArtifact` to the current package version, tarball SHA-256, and file count.
   After the final build and all consumer-facing edits, compute that identity with
   `node --input-type=module -e "import('./scripts/package-fingerprint.mjs').then(async m => console.log(await m.createPackageFingerprint(process.cwd())))"`
   and copy the result into `release-evidence.json` without changing historical repository records.
   The gate rejects artifact drift before publishing; the registry artifact is checked again afterward.
   For a stable version, populate
   `release-evidence.json` and run `npm run stable:check`; the stable gate requires at least ten
   independent repositories, all supported operating systems and languages, clean install/index/
   overview/agent-question paths, relationship-quality thresholds, a benchmark less than 90 days
   old, and the large-repository budget. A paired held-out provider evaluation must cover at least
   20 tasks with three repeats per variant, at least 90% required-file recall, at least 20% context
   token reduction, no more than 2% task-success regression, and independent review. A development
   suite or harness dry run does not satisfy that requirement. It also packs the current tree and
   verifies the artifact identity.
   Generate each repository record from a clean committed checkout with
   `npm run validate:repository -- --repository /absolute/path --id UNIQUE_AUDIT_ID`, then review
   and append its JSON output to `independentRepositories`. The validator packs the current
   CodeAtlas artifact, installs that exact tarball in a disposable consumer, clones the target,
   exercises the installed CLI and public agent API, applies semantic answer-quality checks, and
   records the target commit, CodeAtlas version, validation time, and atlas SHA-256. Never count
   CodeAtlas itself or a development
   fixture as an independent repository.
   Maintainers can run the same operation from **Actions → Stable Release Evidence**. Select an
   independent HTTPS repository, Git ref, unique audit ID, and runner. To renew the entire
   matrix, enable `refresh_pins` instead. This uses the exact commits and operating systems in
   `release-evidence.json`. Review each successful job's JSON artifact and replace the matching
   record by ID. Preserve the previous results in Git history. Use all three runners across
   the evidence set and never execute the target repository's install scripts.
   The publishable tarball intentionally contains runtime output, public declarations, consumer
   documentation, security guidance, changelog, license, and examples only. Maintainer-only files
   such as `RELEASING.md`, `CODE_OF_CONDUCT.md`, and `ROADMAP.md` remain in GitHub and must not be
   added to the npm artifact.
3. Commit the release changes and push them through the normal review process.
4. Before a prerelease, verify that npm's `latest` tag is absent or points to a stable version. If
   an older prerelease was accidentally published to `latest`, remove that dist-tag in npm before
   continuing; the release workflow blocks instead of silently preserving an unsafe default channel.
5. Create and push a tag named exactly `v<package version>`, such as `v1.2.3`.
6. Confirm the `npm Release` workflow succeeds and verify the published package metadata and
   provenance on npm.
7. Verify the public artifact directly with
   `npx --yes --package=@dinesh-das/codeatlas@<version> codeatlas --version`.

Published npm versions are immutable. Never reuse a version after `npm publish` succeeds; correct
the issue in a new semantic version and update all four version sources before tagging it.

The workflow refuses to publish when the Git tag and package version differ. Every release tag
reruns checks and package installation on Linux, macOS, and Windows with Node.js 22.12 and 24,
plus coverage, dependency audit, CodeQL, and the release-evidence gate. The publish job cannot run
until all of them pass. It builds from a clean `dist/`, publishes with explicit provenance, and
uses pinned action commits. The package smoke test installs the exact npm tarball into a disposable
Git repository, invokes the installed binary, initializes CodeAtlas, and verifies synchronized status.
Prerelease versions publish under their prerelease identifier (`beta`, `rc`, and so on) rather
than npm's `latest` dist-tag. Stable versions publish to `latest`.

## Recover after npm accepts a release

If the publish log confirms npm accepted a version, keep the original tag and do not
rerun the npm publish job. Metadata and tarballs can become available at different times.
The separate registry job allows 15 minutes in total for both reads. It verifies the tarball
SHA-256 from the tagged evidence and compares its packaged `server.json` with the tagged file.
An integrity mismatch stops publication immediately.

To finish MCP registration for an existing npm version, run **Actions → npm Release →
Run workflow** on `main` with the exact tag, or use the CLI.

```bash
gh workflow run release.yml --ref main -f tag=v0.11.0-beta.2
```

Manual runs skip npm publication. The workflow uses the verification script on `main`
and reads the manifest and evidence from the selected tag. It publishes only if the
exact MCP version is absent, then allows up to five minutes for registry visibility.
Confirm that the **Verify npm and register MCP server** job succeeds. A matching existing
entry is verified without a second write.

## Rollback

Retain the previous known-good package version and dist-tag before publishing. If installation,
indexing, evidence integrity, or MCP queries regress, restore the affected npm dist-tag to that
version with `npm dist-tag add @dinesh-das/codeatlas@<previous-version> <dist-tag>` and verify a clean
installation and the critical CLI/MCP workflows. Existing consumers can explicitly install the
previous version with `npm install --global @dinesh-das/codeatlas@<previous-version>`.

Moving a dist-tag does not replace versions already installed. Publish a corrected version after
the regression has a test and passes the release checks; never overwrite or reuse an npm version.

Before tagging, the latest push CI must show every Ubuntu/macOS/Windows and Node 22.12/24 check as
green. Never treat the downstream package job being skipped as an independent defect: it is
deliberately blocked when any check matrix entry fails.
