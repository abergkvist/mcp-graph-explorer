// Packs the server, installs the tarball in an empty directory and talks to it over stdio. No database server.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const server = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(server, "package.json"), "utf8"));
const temp = mkdtempSync(join(tmpdir(), "gx-smoke-"));
const client = new Client({ name: "smoke", version: "0" });
try {
  execFileSync("pnpm", ["pack", "--pack-destination", temp], { cwd: server, stdio: "inherit" });
  const tarball = readdirSync(temp).find((file) => file.endsWith(".tgz"));
  const project = mkdtempSync(join(temp, "project-"));
  execFileSync("npm", ["install", join(temp, tarball)], { cwd: project, stdio: "inherit" });
  const installed = join(project, "node_modules", pkg.name);

  await client.connect(new StdioClientTransport({
    command: join(project, "node_modules/.bin/mcp-graph-explorer"),
    env: {
      PATH: process.env.PATH,
      GRAPH_STORE: join(installed, "dist/example.rl"),
      GRAPH_STATE_DIR: join(temp, "state"),
    },
  }));
  assert.equal(client.getServerVersion().version, pkg.version);
  const { tools } = await client.listTools();
  assert.equal(tools.filter((t) => ["get_schema", "query_cypher", "show_result"].includes(t.name)).length, 3);
  const uri = tools.find((t) => t.name === "show_result")._meta.ui.resourceUri;
  const html = (await client.readResource({ uri })).contents[0].text;
  assert.ok(!html.includes("The view is not built"));
  assert.ok(html.length > 500_000);
  assert.ok(existsSync(join(installed, "dist/view-licenses.md")));
  assert.ok(existsSync(join(installed, "LICENSE")) && existsSync(join(installed, "README.md")));
  assert.ok(existsSync(join(installed, "dist/example.rl")));
  const answer = await client.callTool({ name: "query_cypher", arguments: { query: "MATCH (t:Trip) RETURN count(t) AS n" } });
  assert.ok(!answer.isError, answer.content[0].text);
  assert.deepEqual(JSON.parse(answer.content[0].text).table.rows, [[2949]]);
  console.log("smoke: ok");
} finally {
  await client.close();
  rmSync(temp, { recursive: true, force: true });
}
