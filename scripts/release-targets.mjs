import { readFile } from "node:fs/promises";

const inputs = JSON.parse(process.env.INPUTS);
const runners = new Map([
  ["linux", "ubuntu-latest"],
  ["macos", "macos-latest"],
  ["windows", "windows-latest"],
]);
const allowed = new Set(runners.values());
const include = [];
function add(id, repository, ref, runner) {
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]{0,99}$/u.test(id) || !id || !repository || !allowed.has(runner)) {
    throw new Error("Supply a valid audit ID, repository and supported runner.");
  }
  const url = new URL(repository);
  if (!repository.startsWith("https://") || url.username || url.password || url.search || url.hash ||
      !ref || ref.startsWith("-") || /\s/u.test(ref) || ref.includes("\0")) {
    throw new Error("Use a credential-free HTTPS repository URL and a Git ref.");
  }
  include.push({ id, repository: url.href, ref, runner });
}

if (inputs.refresh_pins === true) {
  const evidence = JSON.parse(await readFile("release-evidence.json", "utf8"));
  for (const entry of evidence.independentRepositories) {
    if (!/^[0-9a-f]{40}$/iu.test(entry.commit)) throw new Error("Expected a full Git commit.");
    add(entry.id, entry.repository, entry.commit, runners.get(entry.operatingSystem));
  }
} else {
  add(inputs.audit_id, inputs.repository, inputs.ref, inputs.runner);
}
console.log(`matrix=${JSON.stringify({ include })}`);
