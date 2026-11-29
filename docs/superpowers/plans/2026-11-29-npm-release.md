# npm and MCP Registry Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npx -y mcp-graph-explorer` works without the repository, the server is listed in the MCP Registry, and later releases come from GitHub Actions.

**Architecture:** The server package becomes the published package. Its build bundles the normalizer with esbuild and copies the built view next to the bundle. A smoke test installs the packed tarball and talks to it over stdio.

**Tech Stack:** pnpm workspaces, esbuild, Vite, GitHub Actions, npm trusted publishing, mcp-publisher.

**Spec:** `docs/superpowers/specs/2026-11-29-npm-release-design.md`

## Global Constraints

- Package `mcp-graph-explorer`, registry name `io.github.abergkvist/mcp-graph-explorer`, first version `0.1.0`, `engines.node` `>=22`, license Apache-2.0.
- Nothing is published, tagged or pushed to npm or the registry without Anders saying so at that step.
- No stored npm or registry tokens in GitHub.
- English in code, README and docs. Only necessary tests; no CONTRIBUTING, no changelog file.
- Work on branch `feat/npm-release`. The first commit holds the spec and this plan.

## Review Focus

1. Packing when the view is not built: the build fails; the fallback page is never shipped. (Task 1 check)
2. A tag that does not match the versions in `package.json` and `server.json`: the release stops before publishing. (Task 5 step)
3. `npx` not found by Claude Desktop (nvm and similar): the README gives the absolute-path way. (Task 2, Task 4 check)
4. README links and images on npmjs.com: all resolve. (Task 2 check, Task 4 after publishing)
5. A password in the registry listing's setup form: it is treated as secret. (Task 3 check)

---

### Task 1: A package that works when installed

**Files:**
- Modify: `package.json` (root name `mcp-graph-explorer-workspace`, add script `smoke`)
- Modify: `packages/server/package.json`, `packages/server/src/index.ts`, `packages/server/src/server.ts:49`
- Modify: `packages/normalizer/package.json` (add `"private": true`)
- Modify: `packages/view/vite.config.ts`, `.gitignore`, `.github/workflows/ci.yml`
- Modify: `pnpm-workspace.yaml` (`allowBuilds`), `packages/view/src/host.ts:76`
- Create: `packages/server/build.mjs`, `packages/server/test/smoke.mjs`

**Interfaces:**
- Produces: `pnpm build` writes `packages/server/dist/{index.js,view.html,view-licenses.md}`; `pnpm smoke` packs, installs and checks; `pnpm --filter mcp-graph-explorer pack --pack-destination <dir>` makes the tarball.

- [ ] **Step 1: Write the smoke test** `packages/server/test/smoke.mjs`, a plain Node script (`node:assert`).
  It packs into a temporary directory, runs `npm install <tarball>` in another empty temporary directory, and starts `node_modules/.bin/mcp-graph-explorer` with the client's stdio transport and a temporary `GRAPH_STATE_DIR`. No database. Assertions:

```js
assert.equal(client.getServerVersion().version, pkg.version);
assert.deepEqual(tools.map((t) => t.name).filter((n) => ["get_schema", "query_cypher", "show_result"].includes(n)).length, 3);
const uri = tools.find((t) => t.name === "show_result")._meta.ui.resourceUri;
const html = (await client.readResource({ uri })).contents[0].text;
assert.ok(!html.includes("The view is not built"));
assert.ok(html.length > 500_000);
assert.ok(existsSync(join(installed, "dist/view-licenses.md")));
assert.ok(existsSync(join(installed, "LICENSE")) && existsSync(join(installed, "README.md")));
```

  Add root script `"smoke": "pnpm build && node packages/server/test/smoke.mjs"`.

- [ ] **Step 2: Run `pnpm smoke`.** Expected: FAIL (no package `mcp-graph-explorer` to pack).

- [ ] **Step 3: Change `packages/server/package.json`.**
  - `name` `mcp-graph-explorer`; remove `private`.
  - `bin`: `{ "mcp-graph-explorer": "dist/index.js" }`; `files`: `["dist"]`; `engines.node`: `>=22`.
  - `description`: `Query graph databases with Cypher and see the answer as an interactive graph (MCP Apps)`
  - `mcpName`: `io.github.abergkvist/mcp-graph-explorer`; `author`: `Anders Bergkvist` (no email).
  - `repository`: `{ "type": "git", "url": "git+https://github.com/abergkvist/mcp-graph-explorer.git", "directory": "packages/server" }`; `homepage`, `bugs` on the same repository.
  - `keywords`: `mcp`, `mcp-server`, `mcp-apps`, `graph-database`, `cypher`, `neo4j`, `memgraph`, `arcadedb`.
  - Move `@mcp-graph-explorer/normalizer` to `devDependencies`; add `@mcp-graph-explorer/view` (`workspace:*`, makes pnpm build the view first) and `esbuild`.
  - pnpm 11 stops install scripts of new dependencies: add `allowBuilds: { esbuild: true }` to `pnpm-workspace.yaml`.
  - Scripts: `build` `node build.mjs`, `prepack` `node build.mjs`, `typecheck` unchanged.

- [ ] **Step 4: Write `packages/server/build.mjs`.**
  Remove `dist`; esbuild bundle `src/index.ts` to `dist/index.js` (`platform: "node"`, `format: "esm"`, `target: "node22"`) with every entry in `dependencies` (and its subpaths) external, so only the normalizer is inlined; make the file executable. Copy `../view/dist/index.html` to `dist/view.html` and `../view/dist/licenses.md` to `dist/view-licenses.md`, letting a missing file throw. Copy `../../README.md` and `../../LICENSE` into the package. Add `packages/server/README.md` and `packages/server/LICENSE` to `.gitignore`.

- [ ] **Step 5: Emit the notices** in `packages/view/vite.config.ts`: `build.license: { fileName: "licenses.md" }`. Check that the file lists `react`, `sigma` and `@codemirror/view`.

- [ ] **Step 6: Point the server at its own files.** `index.ts` reads `new URL("./view.html", import.meta.url)`. `server.ts` takes the version from `JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version`; that path is right from both `src` and `dist`. The view reports the same version: `vite.config.ts` reads it from `packages/server/package.json` and injects it with `define`; `host.ts` uses it instead of its literal.

- [ ] **Step 7: Run `pnpm smoke && pnpm typecheck && pnpm test`.** Expected: all pass. Then, with the databases up, `pnpm test:integration`: PASS.

- [ ] **Step 8: Check that a missing view stops the build.** Run `rm -rf packages/view/dist && pnpm --filter mcp-graph-explorer build`. Expected: non-zero exit naming the missing file. Then `pnpm build`.

- [ ] **Step 9: Add `- run: pnpm smoke` to `ci.yml`** after `pnpm test`.

- [ ] **Step 10: Commit** `feat: publishable mcp-graph-explorer package`.

### Task 2: README for someone without the repository

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: the package name and `npx` command from Task 1.

- [ ] **Step 1: Rewrite Quick start.** Requirements: Node 22 or later, Docker, Claude Desktop. Steps:

```bash
mkdir graph-explorer-demo && cd graph-explorer-demo
curl -fsSLO https://raw.githubusercontent.com/abergkvist/mcp-graph-explorer/main/docker/compose.yaml
curl -fsSLO https://raw.githubusercontent.com/abergkvist/mcp-graph-explorer/main/docker/seed.cypher
docker compose up -d neo4j-seed
```

  Configuration (Claude Desktop and the Copilot section) uses `"command": "npx", "args": ["-y", "mcp-graph-explorer"]` with the same `env` as today. One sentence: if the app cannot find `npx`, use its absolute path (`which npx`).
- [ ] **Step 2: Keep Memgraph and ArcadeDB** as an "Other databases" part (`docker compose up -d`), with the bold ArcadeDB schema warning next to its first mention.
- [ ] **Step 3: Move clone, `pnpm install`, `pnpm build` and the `node` path configuration** under Development; add `pnpm smoke` there.
- [ ] **Step 4: Make links absolute.** Images use `https://raw.githubusercontent.com/abergkvist/mcp-graph-explorer/main/...`; `docs/`, `LICENSE` and `docker/seed.cypher` use `https://github.com/abergkvist/mcp-graph-explorer/...`. In-page `#anchors` stay.
- [ ] **Step 5: Check.** `grep -nE "\]\((docs|LICENSE|docker|packages)" README.md` prints nothing. Run the Step 1 commands in an empty directory, using the local copies of the two files, and see `neo4j-seed` exit 0.
- [ ] **Step 6: Commit** `docs: quick start with npx`.

### Task 3: Registry metadata and workflow

**Files:**
- Create: `server.json`, `.github/workflows/publish-registry.yml`

**Interfaces:**
- Consumes: `mcpName`, version and description from Task 1.
- Produces: `server.json` with `version` and `packages[0].version`, both checked in Task 5.

- [ ] **Step 1: Write `server.json`** with `$schema` `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`, `name` = `mcpName`, `title` `Graph Explorer`, the package description, `repository` (`url`, `source: "github"`), `version` `0.1.0`, and one package: `registryType` `npm`, `identifier` `mcp-graph-explorer`, `version` `0.1.0`, `transport` `{ "type": "stdio" }`, `environmentVariables` for every variable in the README table, none required, defaults as in the table, `GRAPH_PASSWORD` with `isSecret: true`.
- [ ] **Step 2: Validate.** Install `mcp-publisher` (`brew install mcp-publisher`; ask first) and run `mcp-publisher validate`. Expected: valid.
- [ ] **Step 3: Write `publish-registry.yml`.** `on: workflow_dispatch`; permissions `id-token: write`, `contents: read`. Copy the cosign install and the verified download of `mcp-publisher` (`MCP_PUBLISHER_VERSION: v1.8.1`) from https://modelcontextprotocol.io/registry/github-actions, then `./mcp-publisher login github-oidc` and `./mcp-publisher publish`.
- [ ] **Step 4: Commit** `chore: MCP Registry metadata`, push the branch and open the pull request (ask first).

### Task 4: First release, by hand (after the pull request is merged)

No code. Each outward step waits for Anders' yes.

- [ ] **Step 1: Anders** creates or confirms an npm account with 2FA and runs `npm login`. `npm whoami` prints the user.
- [ ] **Step 2: Pack** from a clean, up to date `main`: `pnpm install --frozen-lockfile && pnpm smoke`, then pack into a temporary directory. `tar -tzf` shows only `package/{dist/*,package.json,README.md,LICENSE}`.
- [ ] **Step 3: Try it in Claude Desktop** with `"command": "npx", "args": ["-y", "--package=/absolute/path/to/mcp-graph-explorer-0.1.0.tgz", "mcp-graph-explorer"]`. "Show the whole railway network" draws the graph.
- [ ] **Step 4: Publish:** `npm publish <tarball> --access public` (Anders gives the 2FA code, in their own terminal). `npm view mcp-graph-explorer version` prints `0.1.0`. Check the images and links on the npmjs.com page.
- [ ] **Step 5: Tag and release:** `git tag v0.1.0 && git push origin v0.1.0`, `gh release create v0.1.0 --generate-notes`.
- [ ] **Step 6: Registry:** `gh workflow run publish-registry.yml`. The run succeeds and `https://registry.modelcontextprotocol.io/v0/servers?search=mcp-graph-explorer` lists the server.

The README's structure from Task 2 was changed before publishing; the spec describes it.

### Task 5: Releases from tags (second pull request, after `v0.1.0`)

**Files:**
- Create: `.github/workflows/release.yml`
- Modify: `README.md` (short "Releasing" part under Development)

**Interfaces:**
- Consumes: `pnpm smoke`, the pack command (Task 1), `server.json` (Task 3).

- [ ] **Step 1: Write `release.yml`.** `on: push: tags: ["v*"]`; GitHub-hosted runner; permissions `id-token: write`, `contents: write`. Setup as in `ci.yml` but Node 24 with `registry-url: https://registry.npmjs.org`, and `npm install -g npm@12`. Order: version check, `pnpm install --frozen-lockfile`, build, typecheck, test, smoke, pack, `npm stage publish <tarball> --access public`, `gh release create "$GITHUB_REF_NAME" --generate-notes` (with `GH_TOKEN: ${{ github.token }}`).
  The version check fails unless the tag without `v` equals `packages/server/package.json` `.version`, `server.json` `.version` and `server.json` `.packages[0].version`.
- [ ] **Step 2: Test the version check** by running its shell lines locally with `GITHUB_REF_NAME=v0.1.0` (exit 0) and `v9.9.9` (non-zero).
- [ ] **Step 3: Write "Releasing":** bump the three versions, merge, tag, approve the staged version with 2FA, run `publish-registry.yml`.
- [ ] **Step 4: Commit** `ci: release from tags`, push and open the pull request (ask first).

### Task 6: `0.1.1` through the new way

- [ ] **Step 1: Anders** records the GIF in Claude Desktop with the example data only; add it as `docs/demo.gif` at the top of the README (absolute URL, under 10 MB). Bump the three versions to `0.1.1`; merge by pull request.
- [ ] **Step 2: Anders** adds the trusted publisher on npmjs.com: repository `abergkvist/mcp-graph-explorer`, workflow `release.yml`, stage publish only. It expires unless used within 2 days.
- [ ] **Step 3: Tag `v0.1.1`.** The run succeeds; Anders approves the staged version; `npm view mcp-graph-explorer version` prints `0.1.1` and the npm page shows provenance.
- [ ] **Step 4: Run `publish-registry.yml`.** It succeeds.
- [ ] **Step 5: Anders** sets npm publishing access to "Require two-factor authentication and disallow tokens".
