export function validateMcpMetadata(packageJson, server, githubOwner) {
  const repository = /^git\+https:\/\/github\.com\/([^/]+)\/[^/]+\.git$/u
    .exec(packageJson.repository?.url ?? "");
  const packageSlug = packageJson.name?.split("/").at(-1);
  if (!repository || !packageSlug) return ["The GitHub repository URL or npm package name is invalid."];

  const owner = repository[1];
  const expectedName = `io.github.${owner}/${packageSlug}`;
  const errors = [];
  if (packageJson.mcpName !== expectedName || server.name !== expectedName) {
    errors.push(`The npm mcpName and server name must both be ${expectedName}, including capitalization.`);
  }
  if (githubOwner && githubOwner !== owner) {
    errors.push(`The release repository owner must match ${owner} including capitalization.`);
  }
  return errors;
}
