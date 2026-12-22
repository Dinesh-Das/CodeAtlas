import { expect, it } from "vitest";
import { validateMcpMetadata } from "../../scripts/validate-mcp-metadata.mjs";

const packageJson = {
  name: "@dinesh-das/codeatlas",
  repository: { url: "git+https://github.com/Dinesh-Das/CodeAtlas.git" },
  mcpName: "io.github.Dinesh-Das/codeatlas",
};
const server = { name: packageJson.mcpName };

it("accepts the canonical GitHub owner capitalization", () => {
  expect(validateMcpMetadata(packageJson, server, "Dinesh-Das")).toEqual([]);
});

it("rejects lowercase registry names even when the manifests agree", () => {
  const lowerName = "io.github.dinesh-das/codeatlas";
  expect(validateMcpMetadata({ ...packageJson, mcpName: lowerName }, { name: lowerName })).toHaveLength(1);
});

it("rejects mismatched server names and release repository owners", () => {
  expect(validateMcpMetadata(packageJson, { name: "io.github.Dinesh-Das/other" })).toHaveLength(1);
  expect(validateMcpMetadata(packageJson, server, "dinesh-das")).toHaveLength(1);
  expect(validateMcpMetadata({ ...packageJson, repository: {} }, server)).toHaveLength(1);
});
