# Publish to npm and the MCP Registry

## Intent

Make the project easy to try and easy to find: `npx -y mcp-graph-explorer` instead of clone and
build, and a listing in the official MCP Registry. Partly for education: others should be able to
learn from it. So far few people have seen the repository.

## Goals

- One public npm package, `mcp-graph-explorer`, that works without the repository.
- A listing as `io.github.abergkvist/mcp-graph-explorer` in the MCP Registry.
- Releases after the first one come from GitHub Actions with no stored tokens.
- The README shows how to connect your own database, and how to try the server with example data,
  with an animated demo at the top.

## Non-goals

- Streamable HTTP transport, new features, contribution files (CONTRIBUTING, templates).
- Publishing the normalizer as a library.
- A changelog file; GitHub release notes are enough.

## Anti-goals

- A package that installs but shows "The view is not built".
- Extra tooling or tests beyond what releasing needs.

## Approaches

1. **One package with the normalizer bundled in (chosen).** The server build inlines the
   normalizer and copies the built view into the server's `dist`. Third-party dependencies stay
   ordinary dependencies. Adds a bundler to the server build.
2. Publish normalizer and server as two packages. No bundler, but a second package and an npm
   scope to maintain, for a library nobody has asked for.
3. `bundledDependencies`. No second package, but works poorly with pnpm workspaces.

## Design

### Package

- `packages/server` becomes `mcp-graph-explorer`; the root package is renamed to
  `mcp-graph-explorer-workspace`. The normalizer is marked `private`.
- Remove `private` from the server. Add `bin`, `files`, `engines`, `description`, `keywords`,
  `repository` (with `directory`), `homepage`, `bugs`, `author`, `mcpName`.
- The normalizer moves to the server's `devDependencies` and is bundled.
- The view HTML is copied into the server's `dist` and read from there.
- The licenses of the libraries inside the view HTML are written to a notices file in the package
  (Vite's `build.license`). The package also contains `LICENSE` and `README.md`.
- The README uses absolute URLs for images and links, so that it works on npmjs.com.
- The version reported by the server (`server.ts`, now a literal) comes from `package.json`.
- Build the tarball with `pnpm pack` (it rewrites `workspace:*`), publish it with `npm publish`.

### Check before publishing

One smoke test, run in CI: pack, install the tarball in an empty directory, start the installed
binary over stdio, list the tools and read the view resource. It needs no database. The view must
be the real one, not the fallback.

### README

- The introduction says Cypher over BOLT and MCP Apps, and what is tested. The server is local
  (stdio).
- Quick start: connect your own database, in Claude Desktop or GitHub Copilot, with the safety
  notes before the configuration.
- Then the example data: download `compose.yaml` and `seed.cypher`. No clone, no pnpm.
- Faults in external systems (ArcadeDB's schema, hosts dropping the model context) are named
  briefly and as theirs.
- Building from source is under Development.
- A short GIF at the top: question, then graph. Anders records it in Claude Desktop, using only
  the example data.

### Release automation

`release.yml`, on tag `v*`:

1. Install, build, typecheck, test, smoke test.
2. Fail if the tag, `package.json` and `server.json` versions differ.
3. `npm stage publish` with trusted publishing (OIDC). Provenance is automatic.
4. Create the GitHub release with generated notes.

Anders then approves the staged version with 2FA.

`publish-registry.yml`, started by hand after approval: `mcp-publisher login github-oidc`, then
`publish`, with the binary's signature verified as in the registry's documentation. It is separate
because the registry needs the version to be live on npm.

`server.json` lives in the repository root and lists the `GRAPH_*` variables, with the password
marked secret.

### Order of work

1. Pull request: packaging, smoke test, README, `server.json`, `publish-registry.yml`.
2. Anders: npm account with 2FA, `npm login`.
3. Try the packed tarball in Claude Desktop through `npx`.
4. Publish `0.1.0` by hand (assumed necessary: npm's setting lives on an existing package).
   Tag `v0.1.0` and create its GitHub release by hand.
5. Publish `0.1.0` to the registry with `publish-registry.yml`.
6. Second pull request: `release.yml` (added after the `v0.1.0` tag, so that the tag does not
   start it). Anders adds the trusted publisher on npmjs.com. It expires unless used within
   2 days, so do it when `0.1.1` (for example with the GIF) is ready to be tagged.
7. After `0.1.1`: set npm publishing access to require 2FA and disallow tokens.

## Constraints

- A published npm version cannot be overwritten, and removal is limited. Nothing is published
  without Anders saying so.
- The MCP Registry is in preview and may change.
- `npx` in Claude Desktop may not be found with some Node installations (for example nvm). The
  README keeps the absolute-path alternative.

## Left to the builder

Choice of bundler, script names, README wording.

## Sources

- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers)
- [MCP Registry quickstart](https://modelcontextprotocol.io/registry/quickstart)
- [MCP Registry GitHub Actions](https://modelcontextprotocol.io/registry/github-actions)
