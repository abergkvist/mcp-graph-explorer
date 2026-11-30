# Relate as the Default Database Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npx -y mcp-graph-explorer` with no settings opens a bundled example graph in embedded Relate, read-only.

**Architecture:** A second `QueryRunner` runs Cypher in embedded Relate and converts its values to `neo4j-driver` types, so the normalizer and everything after it stay as they are. `loadConfig` picks Relate when no connection setting is given. A checked-in single-file store is copied into the package.

**Tech Stack:** TypeScript, Node 22, pnpm 11, `@relate/relate` 1.4.0, vitest, esbuild.

**Spec:** [docs/superpowers/specs/2026-11-30-relate-default-design.md](../specs/2026-11-30-relate-default-design.md). Background: [docs/relate-notes.md](../../relate-notes.md).

## Global Constraints

- `@relate/relate` is an **optional** dependency pinned to exactly `1.4.0`, loaded only when Relate is selected, and external in the bundle.
- Relate is selected when none of `GRAPH_URI`, `GRAPH_USER`, `GRAPH_PASSWORD`, `GRAPH_DATABASE`, `GRAPH_DIALECT` is set. An empty value counts as not set. Otherwise behaviour is exactly as today.
- Relate is read-only. The store is always opened with `{ readOnly: true }`.
- No change in behaviour for Neo4j, Memgraph or ArcadeDB.
- Package version becomes `0.2.0`.
- Supported: macOS and Linux (x64, arm64), Windows x64. Linux x64 needs glibc 2.39.
- Code, comments and docs in English. Only the tests listed here.
- Every commit message ends with the repository's attribution line.
- Work on a new branch `feat/relate-default` from `spike/relate`.

## Review Focus

1. `GRAPH_STORE` is relative: it is resolved to an absolute path, which errors name (Claude Desktop starts servers in `/`). Task 3.
2. The first calls arrive in parallel: the store is opened once and both answer. Task 2.
3. Opening fails, then the cause is fixed: the next call works without a restart. Task 2.
4. A Cypher error from the engine reaches the model as the engine wrote it, not as "cannot open". Task 2.
5. A user's map or list that looks like a node or path stays a map or list. Task 1.

## File Structure

| File | Responsibility |
|---|---|
| `packages/server/src/relate-values.ts` | Relate values to `neo4j-driver` values |
| `packages/server/src/relate-runner.ts` | Loading, opening and querying Relate |
| `packages/server/src/dialects/relate.ts` | Ids and schema reading for Relate |
| `packages/server/scripts/make-store.mjs` | Builds `data/rinf.rl` from `docker/seed.cypher` |
| `data/rinf.rl` | The example store, checked in |
| `packages/server/test/relate.test.ts` | Tests for the three modules above |

---

### Task 1: Value conversion

**Files:**
- Create: `packages/server/src/relate-values.ts`, `packages/server/test/relate.test.ts`
- Modify: `packages/server/package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`

**Interfaces:**
- Produces: `type RelateModule = typeof import("@relate/relate")` and `createConverter(relate: RelateModule): (value: unknown) => unknown`

- [ ] **Step 1: Add the dependency**

In `packages/server/package.json` add `"optionalDependencies": { "@relate/relate": "1.4.0" }`. In `pnpm-workspace.yaml` add `koffi: false` under `allowBuilds` (koffi ships prebuilt binaries; its install script is not needed). Run `pnpm install`. Expected: succeeds with no ignored-build error.

- [ ] **Step 2: Write the failing tests**

```ts
import { createRequire } from "node:module";
import neo4j from "neo4j-driver";
import { describe, expect, it } from "vitest";
import { normalize, toJson } from "@mcp-graph-explorer/normalizer";
import { createConverter, type RelateModule } from "../src/relate-values.ts";

const relate = createRequire(import.meta.url)("@relate/relate") as RelateModule;
const convert = createConverter(relate);

function query(cypher: string) {
  const conn = relate.Database.open(":memory:").connect();
  conn.query("CREATE (:A {name: 'a'})-[:R {w: 1}]->(:B {name: 'b'})");
  const result = conn.query(cypher);
  return { keys: result.columns, rows: result.rows.map((row) => result.columns.map((key) => convert(row[key]))) };
}

describe("Relate values", () => {
  it("become nodes, relationships and paths the normalizer understands", () => {
    const graph = normalize(query("MATCH p = (a:A)-[r]->(b) RETURN p"), "relate");
    expect(graph.nodes.map((n) => n.labels[0]).sort()).toEqual(["A", "B"]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({ type: "R", props: { w: 1 } });
    expect(graph.edges[0]!.source).toBe(graph.nodes.find((n) => n.labels[0] === "A")!.id);

    const run = query("MATCH (a:A)-[r]->() RETURN a, r");
    expect(neo4j.isNode(run.rows[0]![0] as object)).toBe(true);
    expect(neo4j.isRelationship(run.rows[0]![1] as object)).toBe(true);
  });
  it("show points and temporal values as other databases do", () => {
    const { rows } = query(
      "RETURN point({latitude: 60, longitude: 15}), date('2026-11-30'), datetime('2026-11-30T20:01:02+01:00'), " +
      "localdatetime('2026-11-30T20:01:02'), time('20:01:02+01:00'), localtime('20:01:02'), duration('P1M2D')",
    );
    expect(rows[0]!.map(toJson)).toEqual([
      { srid: 4326, x: 15, y: 60 },
      "2026-11-30",
      "2026-11-30T20:01:02+01:00",
      "2026-11-30T20:01:02",
      "20:01:02+01:00",
      "20:01:02",
      "P1M2DT0S",
    ]);
  });
  // Fails if an upgrade removes the marker that tells real entities apart.
  it("keep user maps and lists that only look like graph values", () => {
    const { rows } = query("MATCH (a:A) RETURN {kind: 'node', elementId: 'x'} AS m, [a, a, a] AS l");
    expect(rows[0]![0]).toEqual({ kind: "node", elementId: "x" });
    expect(neo4j.isPath(rows[0]![1] as object)).toBe(false);
    expect((rows[0]![1] as object[]).every((x) => neo4j.isNode(x))).toBe(true);
  });
});
```

If a temporal string differs only in how the driver formats it, compare with `String()` of the matching driver value; the point is that no value comes out as a map of components.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm build && pnpm exec vitest run packages/server/test/relate.test.ts`
Expected: FAIL, cannot find `../src/relate-values.ts`

- [ ] **Step 4: Implement `createConverter`**

- An entity is an object with an own symbol whose `description` is `"relate.decoded"`; the symbol's value is `"node"` or `"relationship"`. Never decide by keys.
- `new neo4j.types.Node(neo4j.int(id), labels, properties, elementId)`.
- `new neo4j.types.Relationship(neo4j.int(id), neo4j.int(startId), neo4j.int(endId), type, properties, elementId, startElementId, endElementId)`.
- A path is an array of odd length, at least 3, alternating node and relationship entities where each relationship connects its two neighbours, in either direction. Build `Path(start, end, segments)` with `PathSegment`. Other arrays are mapped item by item.
- `CypherPoint`, `CypherDate`, `CypherDateTime` (`zone ?? undefined` as the zone id), `CypherLocalDateTime`, `CypherTime`, `CypherLocalTime`, `CypherDuration` (months, days, seconds, nanos) become the matching `neo4j.types` class; `CypherVector` becomes its `values` array.
- Other objects are mapped value by value, including properties. Everything else passes through.

- [ ] **Step 5: Run the tests**

Run: `pnpm build && pnpm exec vitest run packages/server/test/relate.test.ts && pnpm typecheck`
Expected: PASS

- [ ] **Step 6: Commit** — `feat: convert Relate values to driver values`

---

### Task 2: Runner, dialect and example store

**Files:**
- Create: `packages/server/scripts/make-store.mjs`, `data/rinf.rl`, `packages/server/src/relate-runner.ts`, `packages/server/src/dialects/relate.ts`
- Modify: `packages/server/src/dialects/index.ts`, `packages/server/test/relate.test.ts`

**Interfaces:**
- Consumes: `createConverter`, `RelateModule`; `QueryRunner` from `runner.ts`; `LIMITS` from `config.ts`
- Produces: `createRelateRunner(store: string, load?: () => Promise<RelateModule>): QueryRunner`; `relate: DialectAdapter`; `adapterFor("relate")` returns it

- [ ] **Step 1: Write the store script and build the store**

`node packages/server/scripts/make-store.mjs` takes no arguments. It resolves paths from its own location, removes `data/rinf.rl`, drops lines that start with `//` from `docker/seed.cypher`, splits on a `;` at the end of a line, runs each statement with `query`, and sets the file mode to `0644` (Relate creates `0600`). It prints the node and relationship counts.

Run it. Expected: `166 nodes, 168 relationships`. Run it again; `git hash-object data/rinf.rl` gives the same value both times.

- [ ] **Step 2: Write the failing tests** (add to `relate.test.ts`)

```ts
const store = fileURLToPath(new URL("../../../data/rinf.rl", import.meta.url));

describe("Relate runner", () => {
  const runner = createRelateRunner(store);

  it("reads the example store and cuts at maxRows", async () => {
    const all = await runner.run("MATCH (n) RETURN n");
    expect(all.rows).toHaveLength(166);
    expect(all.truncated).toBe(false);
    const cut = await runner.run("MATCH (n) RETURN n.name AS name LIMIT $n", { n: 5 }, 2);
    expect(cut).toMatchObject({ keys: ["name"], truncated: true });
    expect(cut.rows).toHaveLength(2);
  });
  it("rejects writes, also when asked to write", async () => {
    await expect(runner.run("CREATE (:X)", {}, 1000, true)).rejects.toThrow(/read-only mode/);
    expect(runner.accessMode).toBe("read");
  });
  it("passes the engine's own error on", async () => {
    await expect(runner.run("MATCH (n RETURN n")).rejects.toThrow(/syntax error/);
  });
  it("reads the schema", async () => {
    const schema = await readSchema(runner, adapterFor("relate"));
    expect(schema.dialect).toBe("relate");
    expect(schema.labels.map((l) => [l.label, l.count])).toEqual([["TrackSection", 84], ["Junction", 54], ["Station", 28]]);
  });
  it("opens once for parallel first calls", async () => {
    let loads = 0;
    const fresh = createRelateRunner(store, async () => (loads++, relate));
    await Promise.all([fresh.run("RETURN 1"), fresh.run("RETURN 1")]);
    expect(loads).toBe(1);
  });
  it("names a store it cannot open, and tries again next time", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "gx-relate-")), "later.rl");
    const late = createRelateRunner(path);
    await expect(late.run("RETURN 1")).rejects.toThrow(`Cannot open the Relate store ${path}`);
    copyFileSync(store, path);
    await expect(late.run("RETURN 1")).resolves.toMatchObject({ keys: ["1"] });
  });
  it("explains a library that does not load", async () => {
    const broken = createRelateRunner(store, async () => { throw new Error("GLIBC_2.39 not found"); });
    await expect(broken.run("RETURN 1")).rejects.toThrow(/GLIBC_2.39 not found[\s\S]*GRAPH_URI/);
  });
});
```

Add the imports this needs: `copyFileSync`, `mkdtempSync` from `node:fs`; `tmpdir`, `join`, `fileURLToPath`; `createRelateRunner`, `adapterFor`, `readSchema`.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm build && pnpm exec vitest run packages/server/test/relate.test.ts`
Expected: FAIL, cannot find `../src/relate-runner.ts`

- [ ] **Step 4: Implement `createRelateRunner`**

- Default `load`: `const m = await import("@relate/relate")`, return `m.default ?? m`. Only a type import at the top of the file.
- Load and open on the first `run`, keeping the promise so parallel calls share it; clear it on failure.
- Error texts:
  - load: `Relate could not be loaded on this machine: <cause>. It runs on macOS and Linux (x64, arm64) and Windows (x64); Linux x64 needs glibc 2.39 or later. To use a Bolt database instead, set GRAPH_URI.`
  - open: `Cannot open the Relate store <store>: it is missing, not a Relate store, or open for writing elsewhere (<cause>).`
- Each `run`: new `db.connect()`, `setStatementTimeout(LIMITS.timeoutMs)`, `queryAsync(cypher, params)` with plain parameters. `keys` is `result.columns`; rows are the first `maxRows`, converted, in column order; `truncated` is whether there were more.
- `accessMode` is `"read"`, the `write` argument is ignored, `runShow` rejects, `close` drops the reference.

- [ ] **Step 5: Implement the dialect**

`relate`: `name: "relate"`, `idExpr` is `elementId(v)`, `toIdParam: (id) => id || undefined`, `readSchema` is `readGeneric(runner, { listsNames: true, readMarks: showMarks })`. In `dialects/index.ts`, `adapterFor("relate")` returns it, but it is **not** added to `dialects`, whose keys are the choices for `GRAPH_DIALECT`.

- [ ] **Step 6: Run the tests**

Run: `pnpm test && pnpm typecheck`
Expected: PASS

- [ ] **Step 7: Commit** — `feat: run queries in embedded Relate`

---

### Task 3: Selection, wiring and packaging

**Files:**
- Modify: `packages/server/src/config.ts`, `packages/server/src/index.ts`, `packages/server/build.mjs`, `packages/server/test/unit.test.ts`, `packages/server/test/smoke.mjs`

**Interfaces:**
- Consumes: `createRelateRunner`, `adapterFor("relate")`
- Produces: `Config.relate?: { store?: string }`. Absent means Bolt. `store` absent means the bundled example. With Relate, `uri` is `relate:<absolute store>` or `relate:example` (it keys the state files), `dialect` is `"relate"`, `user` and `password` are `""`.

- [ ] **Step 1: Write the failing tests** (in `unit.test.ts`)

```ts
  it("picks Relate only when no connection setting is given", () => {
    expect(loadConfig({})).toMatchObject({ relate: {}, dialect: "relate", uri: "relate:example", accessMode: "read" });
    expect(loadConfig({ GRAPH_URI: "", GRAPH_STORE: "" }).relate).toEqual({});
    for (const name of ["GRAPH_URI", "GRAPH_USER", "GRAPH_PASSWORD", "GRAPH_DATABASE", "GRAPH_DIALECT"]) {
      const config = loadConfig({ [name]: name === "GRAPH_DIALECT" ? "neo4j" : "x" });
      expect(config.relate).toBeUndefined();
      expect(config.dialect).toBe("neo4j");
    }
  });
  it("resolves GRAPH_STORE and keys the state by it", () => {
    const store = resolve("graphs/mine.rl");
    expect(loadConfig({ GRAPH_STORE: "graphs/mine.rl" })).toMatchObject({ relate: { store }, uri: `relate:${store}` });
  });
  it("refuses settings that do not go together", () => {
    expect(() => loadConfig({ GRAPH_STORE: "a.rl", GRAPH_URI: "bolt://x" })).toThrow(/GRAPH_STORE.*GRAPH_URI/);
    expect(() => loadConfig({ GRAPH_ACCESS_MODE: "write" })).toThrow(/Write mode.*GRAPH_URI/);
  });
```

Update the existing test "is read-only unless write mode is chosen explicitly": give its write, `arcadedb` and `arango` cases a `GRAPH_URI` or dialect so they exercise Bolt.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm build && pnpm exec vitest run packages/server/test/unit.test.ts`
Expected: the new tests FAIL

- [ ] **Step 3: Implement the selection in `loadConfig`**

Messages:
- `GRAPH_STORE is for Relate and cannot be combined with <the Bolt settings that are set>. Remove one or the other.`
- `Write mode is not supported with Relate. Remove GRAPH_ACCESS_MODE, or set GRAPH_URI to use a Bolt database.`

Without Relate the returned values are the same as today.

- [ ] **Step 4: Wire it up**

In `index.ts`: with `config.relate`, the runner is `createRelateRunner(config.relate.store ?? fileURLToPath(new URL("./example.rl", import.meta.url)))`, else `createRunner(config)`. A configuration error prints `graph-explorer: <message>` to stderr and exits with code 1, without a stack trace.

In `build.mjs`: add the keys of `optionalDependencies` to `external`, and copy `../../data/rinf.rl` to `dist/example.rl`.

- [ ] **Step 5: Extend the smoke test**

The server there already starts with no connection settings. Add:

```js
  assert.ok(existsSync(join(installed, "dist/example.rl")));
  const answer = await client.callTool({ name: "query_cypher", arguments: { query: "MATCH (n) RETURN count(n) AS n" } });
  assert.ok(!answer.isError, answer.content[0].text);
  assert.deepEqual(JSON.parse(answer.content[0].text).table.rows, [[166]]);
```

Change the file's first comment: it needs no database server.

- [ ] **Step 6: Run everything**

Run: `pnpm test && pnpm typecheck && pnpm smoke`
Expected: PASS, ending with `smoke: ok`

Run: `docker compose -f docker/compose.yaml up -d && pnpm test:integration`
Expected: PASS (nothing changed for Bolt)

- [ ] **Step 7: Commit** — `feat: use Relate when no database is configured`

---

### Task 4: Documentation and metadata

**Files:**
- Modify: `README.md`, `LICENSE`, `server.json`, `packages/server/package.json`

- [ ] **Step 1: Metadata**

- `server.json`: version `0.2.0` in both places; description `Query a graph with Cypher, in embedded Relate or over Bolt, and see it as an interactive graph`; remove `default` from `GRAPH_URI` and `GRAPH_DIALECT` and say in their descriptions what happens when unset; add `GRAPH_STORE` ("Path to a Relate store; the bundled example if not set").
- `packages/server/package.json`: version `0.2.0`, the same description, keyword `relate`.

- [ ] **Step 2: README**

Cover what the spec's "Documentation" section lists, and also:
- Quick start begins with the configuration without `env`, for Claude Desktop, Codex and Copilot; the Bolt configurations follow.
- A section "Relate mode" with the choice (single file, read-only) and the reason, as in the spec.
- Upgrading from 0.1: whoever relied on `bolt://localhost:7687` with no settings sets `GRAPH_URI`.
- The example-data section: Relate needs no Docker; Docker is for trying the Bolt databases.
- The settings table shows no default dialect or address when Relate is used.
- Data: the RINF data in `data/rinf.rl` and in the npm package is not covered by Apache-2.0.
- Development: how to rebuild the store, and the new module in the package table.

- [ ] **Step 3: LICENSE**

Append after the existing text:

```
---

The example data (docker/seed.cypher, data/rinf.rl and dist/example.rl in the npm package) comes
from the Register of Infrastructure (RINF) of the European Union Agency for Railways. It is not
covered by the Apache License above; the publisher's terms apply.
```

- [ ] **Step 4: Check**

Run: `pnpm test && pnpm smoke`
Expected: PASS. `jq -r .version packages/server/package.json server.json` shows `0.2.0`.

- [ ] **Step 5: Commit** — `docs: Relate as the default database`

---

## After the tasks (by hand)

Point Claude Desktop at the build with no `env`, ask "Show the whole railway network", expand a node, click one and ask about "this one", and run an edited query in the view.
